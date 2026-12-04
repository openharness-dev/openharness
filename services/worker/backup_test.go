package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/pulumi/pulumi/sdk/v3/go/pulumi"

	"openharness/internal/objstore"
	"openharness/internal/objstore/objtest"
)

func testStore(t *testing.T) (*objtest.Server, *objstore.Store) {
	t.Helper()
	srv := objtest.New(t)
	s, err := objstore.New(srv.URL, "bucket", "id", "secret")
	if err != nil {
		t.Fatal(err)
	}
	return srv, s
}

// needs returns a program's path, skipping the test without it unless the
// environment variable says it must be there (CI).
func needs(t *testing.T, name, required string) string {
	t.Helper()
	p, err := exec.LookPath(name)
	if err != nil {
		if os.Getenv(required) != "" {
			t.Fatalf("%s is required here", name)
		}
		t.Skip(name + " not installed")
	}
	return p
}

// TestPulumiStateSurvivesDiskLoss runs the real Pulumi CLI against a
// program with no cloud resources: create, lose the disk, then update and
// remove the same deployment from the copy in object storage.
func TestPulumiStateSurvivesDiskLoss(t *testing.T) {
	needs(t, "pulumi", "OPENHARNESS_REQUIRE_PULUMI")
	srv, store := testStore(t)
	prog := func(p Plan) pulumi.RunFunc {
		return func(ctx *pulumi.Context) error {
			var c struct{ pulumi.ResourceState }
			if err := ctx.RegisterComponentResource("test:index:Thing", "thing", &c); err != nil {
				return err
			}
			ctx.Export("instanceId", pulumi.ToSecret(pulumi.String("i-"+p.Slug)))
			return nil
		}
	}
	prov := func() *pulumiProvisioner {
		// The backend folder doesn't exist yet, as on a fresh volume.
		return &pulumiProvisioner{backendURL: "file://" + t.TempDir() + "/state/pulumi", passphrase: "test", workDir: t.TempDir(), backups: store, prog: prog}
	}
	ctx, id, creds := t.Context(), newID(), CloudCreds{RoleArn: "arn:aws:iam::123456789012:role/x", Token: "t"}
	plan := Plan{DeploymentID: id, Region: "eu-west-1", Slug: "one"}
	out, err := prov().Up(ctx, plan, creds, io.Discard)
	if err != nil || out.InstanceID != "i-one" {
		t.Fatalf("up: %+v %v", out, err)
	}
	if k := srv.Keys(); len(k) != 1 || k[0] != stateKey(id) {
		t.Fatalf("saved state = %v", k)
	}
	raw, _ := store.Get(ctx, stateKey(id), maxStateBytes)
	if strings.Contains(string(raw), "i-one") || strings.Contains(string(raw), "resources") {
		t.Fatal("the saved state is readable")
	}

	// A new disk: the state comes back, and the deployment can be removed.
	fresh := prov()
	s, cleanup, err := fresh.stack(ctx, id, plan.Region, creds, nil)
	if err != nil {
		t.Fatal(err)
	}
	st, err := s.Export(ctx)
	cleanup()
	if err != nil || !hasResources(st) {
		t.Fatalf("state was not restored: %v", err)
	}
	plan.Slug = "two"
	if out, err := fresh.Up(ctx, plan, creds, io.Discard); err != nil || out.InstanceID != "i-two" {
		t.Fatalf("update after restore: %+v %v", out, err)
	}

	// With storage unreachable, a disk without state must not start over.
	srv.SetDown(true)
	if _, err := prov().Up(ctx, plan, creds, io.Discard); err == nil {
		t.Fatal("deployed without being able to check for saved state")
	}
	srv.SetDown(false)
	if err := fresh.Destroy(ctx, id, plan.Region, creds, io.Discard); err != nil {
		t.Fatal(err)
	}
	if k := srv.Keys(); len(k) != 0 {
		t.Fatalf("state left after removal: %v", k)
	}
}

func TestSeal(t *testing.T) {
	secret := []byte(`{"token":"ohd_secret"}`)
	a, err := seal("pass", "dep-1", secret)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := seal("pass", "dep-1", secret)
	if string(a) == string(b) || strings.Contains(string(a), "ohd_") {
		t.Fatal("not encrypted with a fresh key each time")
	}
	if got, err := unseal("pass", "dep-1", a); err != nil || string(got) != string(secret) {
		t.Fatalf("unseal: %q %v", got, err)
	}
	damaged := append([]byte{}, a...)
	damaged[len(damaged)-1] ^= 1
	for name, f := range map[string]func() ([]byte, error){
		"wrong passphrase":   func() ([]byte, error) { return unseal("other", "dep-1", a) },
		"another deployment": func() ([]byte, error) { return unseal("pass", "dep-2", a) },
		"damaged":            func() ([]byte, error) { return unseal("pass", "dep-1", damaged) },
		"plain file":         func() ([]byte, error) { return unseal("pass", "dep-1", secret) },
	} {
		if _, err := f(); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestDatabaseBackup(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	pgDump := needs(t, "pg_dump", "OPENHARNESS_REQUIRE_PG_DUMP")
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	srv, store := testStore(t)
	b := &dbBackup{store: store, cfg: cfg, pgDump: pgDump, tmp: t.TempDir(), log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	ctx, now := context.Background(), time.Now()
	if due, err := b.due(ctx, now); !due || err != nil {
		t.Fatalf("first backup not due: %v", err)
	}
	if err := store.Put(ctx, "db/ancient.dump", []byte("x"), ""); err != nil {
		t.Fatal(err)
	}
	srv.Age("db/ancient.dump", dbBackupKeep+time.Hour)
	if err := b.run(ctx, now); err != nil {
		// A role that can't read every row must fail, not save part of it.
		if strings.Contains(err.Error(), "row-level security") && len(srv.Keys()) == 1 {
			t.Skip("this database role can't make full backups: " + err.Error())
		}
		t.Fatal(err)
	}
	keys := srv.Keys()
	if len(keys) != 1 || keys[0] == "db/ancient.dump" {
		t.Fatalf("backups = %v", keys)
	}
	dump, err := store.Get(ctx, keys[0], 1<<30)
	if err != nil || !strings.HasPrefix(string(dump), "PGDMP") {
		t.Fatalf("not a pg_dump file: %v", err)
	}
	if due, _ := b.due(ctx, now.Add(time.Hour)); due {
		t.Fatal("due again after an hour")
	}
	// A failed dump stores nothing and deletes nothing.
	bad := cfg.Copy()
	bad.Database = "no_such_database"
	b.cfg = bad
	if err := b.run(ctx, now.Add(dbBackupKeep*2)); err == nil || len(srv.Keys()) != 1 {
		t.Fatalf("failed dump: err=%v left=%v", err, srv.Keys())
	}
	if _, err := store.Get(ctx, "db/ancient.dump", 10); !errors.Is(err, objstore.ErrNotFound) {
		t.Fatal("old backup kept past retention")
	}
}
