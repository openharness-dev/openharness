package main

// Copies kept in object storage (Cloudflare R2), all optional:
//
//   pulumi/dep-<id>.state each deployment's Pulumi state, after every change.
//                         If the worker's disk is lost, the next job for that
//                         deployment restores it, so it can still be updated
//                         and removed. Encrypted with
//                         PULUMI_CONFIG_PASSPHRASE (seal.go).
//   db/<time>.dump        a full database dump every night, kept 30 days
//                         (pg_restore format), independent of the database
//                         provider's own backups.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/pulumi/pulumi/sdk/v3/go/auto"
	"github.com/pulumi/pulumi/sdk/v3/go/common/apitype"

	"openharness/internal/objstore"
)

const (
	dbBackupEvery = 24 * time.Hour
	dbBackupKeep  = 30 * 24 * time.Hour
	maxStateBytes = 64 << 20
)

func stateKey(deploymentID string) string { return "pulumi/" + stackName(deploymentID) + ".state" }

func hasResources(d apitype.UntypedDeployment) bool {
	var v struct {
		Resources []json.RawMessage `json:"resources"`
	}
	return json.Unmarshal(d.Deployment, &v) == nil && len(v.Resources) > 0
}

// restoreState imports the saved state into a stack that has none. An
// unreadable copy is an error: carrying on would create everything twice.
func (pp *pulumiProvisioner) restoreState(ctx context.Context, s auto.Stack, deploymentID string) error {
	if pp.backups == nil {
		return nil
	}
	cur, err := s.Export(ctx)
	if err != nil {
		return fmt.Errorf("read deployment state: %w", err)
	}
	if hasResources(cur) {
		return nil
	}
	raw, err := pp.backups.Get(ctx, stateKey(deploymentID), maxStateBytes)
	if errors.Is(err, objstore.ErrNotFound) {
		return nil // a new deployment
	}
	if err != nil {
		return fmt.Errorf("check for saved deployment state: %w", err)
	}
	if raw, err = unseal(pp.passphrase, stackName(deploymentID), raw); err != nil {
		return fmt.Errorf("saved deployment state: %w", err)
	}
	var saved apitype.UntypedDeployment
	if err := json.Unmarshal(raw, &saved); err != nil {
		return fmt.Errorf("saved deployment state: %w", err)
	}
	if err := s.Import(ctx, saved); err != nil {
		return fmt.Errorf("restore deployment state: %w", err)
	}
	slog.Warn("restored deployment state from object storage", "deployment", deploymentID)
	return nil
}

// saveState copies the stack's state after a change, successful or not. It
// runs even if the job was cancelled.
func (pp *pulumiProvisioner) saveState(ctx context.Context, s auto.Stack, deploymentID string) {
	if pp.backups == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
	defer cancel()
	st, err := s.Export(ctx)
	if err == nil {
		var b []byte
		if b, err = json.Marshal(st); err == nil {
			b, err = seal(pp.passphrase, stackName(deploymentID), b)
		}
		if err == nil {
			err = pp.backups.Put(ctx, stateKey(deploymentID), b, "application/octet-stream")
		}
	}
	if err != nil {
		slog.Error("copy deployment state to object storage", "deployment", deploymentID, "err", err.Error())
	}
}

// dbBackup dumps the database to object storage once a day.
type dbBackup struct {
	store  *objstore.Store
	cfg    *pgx.ConnConfig
	pgDump string
	tmp    string
	log    *slog.Logger
}

// due reports whether the newest backup is older than a day.
func (b *dbBackup) due(ctx context.Context, now time.Time) (bool, error) {
	objs, err := b.store.List(ctx, "db/")
	if err != nil {
		return false, err
	}
	for _, o := range objs {
		if now.Sub(o.LastModified) < dbBackupEvery {
			return false, nil
		}
	}
	return true, nil
}

// readAllRole names a role to dump as when the connecting one is subject to
// row-level security (pg_dump refuses to make a partial dump). Neon's owner
// role, for example, is a member of neon_superuser, which is exempt.
func (b *dbBackup) readAllRole(ctx context.Context) (string, error) {
	conn, err := pgx.ConnectConfig(ctx, b.cfg)
	if err != nil {
		return "", err
	}
	defer conn.Close(context.WithoutCancel(ctx))
	var role string
	err = conn.QueryRow(ctx, `
		select case when me.rolsuper or me.rolbypassrls then '' else coalesce((
			select r.rolname from pg_roles r
			where (r.rolbypassrls or r.rolsuper) and pg_has_role(current_user, r.oid, 'MEMBER')
			order by r.rolsuper, r.rolname limit 1), '') end
		from pg_roles me where me.rolname = current_user`).Scan(&role)
	return role, err
}

func (b *dbBackup) run(ctx context.Context, now time.Time) error {
	f, err := os.CreateTemp(b.tmp, "db-*.dump")
	if err != nil {
		return err
	}
	f.Close()
	defer os.Remove(f.Name())
	args := []string{"--format=custom", "--no-owner", "--file=" + f.Name()}
	role, err := b.readAllRole(ctx)
	if err != nil {
		return err
	}
	if role != "" {
		args = append(args, "--role="+role)
	}
	cmd := exec.CommandContext(ctx, b.pgDump, args...)
	// Same rule as the database URL: "require" (Neon) has no plain fallback.
	ssl := "disable"
	if b.cfg.TLSConfig != nil {
		ssl = "require"
		for _, f := range b.cfg.Fallbacks {
			if f.TLSConfig == nil {
				ssl = "prefer"
			}
		}
	}
	// Connection details go in the environment, not on the command line.
	cmd.Env = []string{
		"PATH=" + os.Getenv("PATH"), "PGHOST=" + b.cfg.Host, "PGPORT=" + strconv.Itoa(int(b.cfg.Port)),
		"PGUSER=" + b.cfg.User, "PGPASSWORD=" + b.cfg.Password, "PGDATABASE=" + b.cfg.Database, "PGSSLMODE=" + ssl,
	}
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if len(msg) > 600 {
			msg = msg[:600]
		}
		return fmt.Errorf("pg_dump: %w: %s", err, msg)
	}
	name := now.UTC().Format("2006-01-02T150405Z") + ".dump"
	if err := b.store.PutFile(ctx, "db/"+name, f.Name(), "application/octet-stream", name); err != nil {
		return err
	}
	// Old backups go only once a new one is safely stored.
	_, err = b.store.Prune(ctx, "db/", now.Add(-dbBackupKeep))
	return err
}

// loop checks every hour, so a missed night is caught up.
func (b *dbBackup) loop(ctx context.Context) {
	for {
		c, cancel := context.WithTimeout(ctx, 30*time.Minute)
		due, err := b.due(c, time.Now())
		if err == nil && due {
			start := time.Now()
			if err = b.run(c, start); err == nil {
				b.log.Info("database backed up to object storage", "took", time.Since(start).Round(time.Millisecond).String())
			}
		}
		cancel()
		if err != nil && ctx.Err() == nil {
			b.log.Error("DATABASE BACKUP FAILED", "err", err.Error())
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Hour):
		}
	}
}
