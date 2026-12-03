package main

// The worker's database access. Tenant tables are read and written inside
// the job's org (row-level security, the tenant role), like the API does.
// deployment_tokens is the one platform table, written as the connecting role.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var errNotFound = errors.New("not found")

type store struct{ *pgxpool.Pool }

func (s store) inOrg(ctx context.Context, orgID string, fn func(pgx.Tx) error) error {
	return pgx.BeginTxFunc(ctx, s.Pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, orgID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `set local role openharness_tenant`); err != nil {
			return err
		}
		return fn(tx)
	})
}

// deployment is what a job needs about one deployment.
type deployment struct {
	ID, OrgID, HarnessName, Environment string
	ConnectionID, RoleArn               string
	Region, InstanceType, Slug, Status  string
	Spec                                json.RawMessage
	KeyHashes                           []string
}

func (s store) load(ctx context.Context, orgID, id string) (deployment, error) {
	d := deployment{OrgID: orgID}
	err := s.inOrg(ctx, orgID, func(tx pgx.Tx) error {
		var role *string
		err := tx.QueryRow(ctx, `
			select d.id, h.name, d.environment, d.connection_id, c.role_arn, d.region, d.instance_type, d.slug, d.status, v.spec
			from deployments d
			join harnesses h on h.id = d.harness_id
			join cloud_connections c on c.id = d.connection_id
			join harness_versions v on v.id = d.version_id
			where d.id = $1`, id).Scan(&d.ID, &d.HarnessName, &d.Environment, &d.ConnectionID, &role, &d.Region, &d.InstanceType, &d.Slug, &d.Status, &d.Spec)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if role != nil {
			d.RoleArn = *role
		}
		rows, err := tx.Query(ctx, `select key_hash from endpoint_keys where deployment_id = $1 and revoked_at is null order by created_at`, id)
		if err != nil {
			return err
		}
		d.KeyHashes, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	return d, err
}

// update sets status and message, optionally the endpoint and outputs, and
// appends an event, in one transaction.
func (s store) update(ctx context.Context, orgID, id, status, message, eventKind, eventMsg string, endpoint *string, outputs *Outputs) error {
	return s.inOrg(ctx, orgID, func(tx pgx.Tx) error {
		var outJSON *string
		if outputs != nil {
			b, _ := json.Marshal(outputs)
			s := string(b)
			outJSON = &s
		}
		if _, err := tx.Exec(ctx, `update deployments set status = $2, status_message = $3,
				endpoint_url = coalesce($4, endpoint_url), outputs = coalesce($5::jsonb, outputs), updated_at = now()
			where id = $1`, id, status, message, endpoint, outJSON); err != nil {
			return err
		}
		if eventKind == "" {
			return nil
		}
		_, err := tx.Exec(ctx, `insert into deployment_events (id, org_id, deployment_id, kind, message) values ($1, $2, $3, $4, $5)`,
			newID(), orgID, id, eventKind, eventMsg)
		return err
	})
}

// event appends an event without changing the deployment.
func (s store) event(ctx context.Context, orgID, id, kind, msg string) error {
	return s.inOrg(ctx, orgID, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `insert into deployment_events (id, org_id, deployment_id, kind, message) values ($1, $2, $3, $4, $5)`,
			newID(), orgID, id, kind, msg)
		return err
	})
}

// newDeploymentToken makes a heartbeat token and keeps it and the previous
// one valid (the agent picks up the new one within 5 minutes).
func (s store) newDeploymentToken(ctx context.Context, orgID, id string) (string, error) {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	tok := "ohd_" + base64.RawURLEncoding.EncodeToString(b)
	sum := sha256.Sum256([]byte(tok))
	err := pgx.BeginTxFunc(ctx, s.Pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `insert into deployment_tokens (token_hash, org_id, deployment_id) values ($1, $2, $3)`,
			hex.EncodeToString(sum[:]), orgID, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `delete from deployment_tokens where deployment_id = $1 and token_hash not in
			(select token_hash from deployment_tokens where deployment_id = $1 order by created_at desc limit 2)`, id)
		return err
	})
	return tok, err
}

func (s store) dropTokens(ctx context.Context, id string) error {
	_, err := s.Exec(ctx, `delete from deployment_tokens where deployment_id = $1`, id)
	return err
}

// newID returns a UUIDv7, matching the rest of the platform.
func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	ms := uint64(time.Now().UnixMilli())
	for i := 0; i < 6; i++ {
		b[i] = byte(ms >> (40 - 8*i))
	}
	b[6] = b[6]&0x0f | 0x70
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}
