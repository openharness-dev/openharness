package main

// Cloud connections, deployments, endpoint keys and usage. Every tenant
// query runs in inOrgTx (row-level security + the tenant role); the one
// exception is the heartbeat token lookup, which only maps a token hash to
// its org and deployment.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	errInUse           = errors.New("in use")
	errNotVerified     = errors.New("connection not verified")
	errNoVersion       = errors.New("environment has no version")
	errAlreadyDeployed = errors.New("already deployed")
	errGone            = errors.New("deployment destroyed")
)

// ------------------------------------------------------------------ types

type Connection struct {
	ID            string     `json:"id"`
	Provider      string     `json:"provider"`
	Name          string     `json:"name"`
	AccountID     string     `json:"accountId"`
	DefaultRegion string     `json:"defaultRegion"`
	RoleArn       *string    `json:"roleArn"`
	Status        string     `json:"status"`
	LastCheckedAt *time.Time `json:"lastCheckedAt"`
	LastError     *string    `json:"lastError"`
	Deployments   int        `json:"deployments"`
	CreatedBy     *string    `json:"createdBy"`
	CreatedAt     time.Time  `json:"createdAt"`
}

type Deployment struct {
	ID              string          `json:"id"`
	HarnessID       string          `json:"harnessId"`
	HarnessName     string          `json:"harnessName"`
	Environment     string          `json:"environment"`
	Version         int             `json:"version"`
	ConnectionID    string          `json:"connectionId"`
	ConnectionName  string          `json:"connectionName"`
	Region          string          `json:"region"`
	InstanceType    string          `json:"instanceType"`
	Slug            string          `json:"slug"`
	Status          string          `json:"status"`
	StatusMessage   string          `json:"statusMessage"`
	EndpointURL     *string         `json:"endpointUrl"`
	LastHeartbeatAt *time.Time      `json:"lastHeartbeatAt"`
	Heartbeat       json.RawMessage `json:"heartbeat"`
	Outputs         json.RawMessage `json:"outputs"`
	CreatedBy       *string         `json:"createdBy"`
	CreatedAt       time.Time       `json:"createdAt"`
	UpdatedAt       time.Time       `json:"updatedAt"`
}

type DeploymentEvent struct {
	Kind    string    `json:"kind"`
	Message string    `json:"message"`
	Actor   *string   `json:"actor"`
	At      time.Time `json:"at"`
}

type EndpointKey struct {
	ID        string     `json:"id"`
	Label     string     `json:"label"`
	Prefix    string     `json:"prefix"`
	CreatedBy *string    `json:"createdBy"`
	CreatedAt time.Time  `json:"createdAt"`
	RevokedAt *time.Time `json:"revokedAt"`
}

type UsageDay struct {
	Day       string `json:"day"`
	Requests  int64  `json:"requests"`
	Errors    int64  `json:"errors"`
	TokensIn  int64  `json:"tokensIn"`
	TokensOut int64  `json:"tokensOut"`
	P95Ms     *int64 `json:"p95Ms"` // upper bound of the bucket holding the 95th percentile; nil when over the last bound
}

type DeploymentDetail struct {
	Deployment
	Events []DeploymentEvent `json:"events"`
	Keys   []EndpointKey     `json:"keys"`
	Usage  []UsageDay        `json:"usage"`
}

type DeploymentInput struct {
	HarnessID    string
	Environment  string
	ConnectionID string
	Region       string
	InstanceType string
}

// DeployStore is the deploy data the API reads and writes.
type DeployStore interface {
	CreateConnection(ctx context.Context, orgID string, a Actor, name, accountID, region string) (Connection, error)
	ListConnections(ctx context.Context, orgID string) ([]Connection, error)
	GetConnection(ctx context.Context, orgID, id string) (Connection, error)
	RecordConnectionCheck(ctx context.Context, orgID, id string, a Actor, roleArn string, checkErr error) (Connection, error)
	UpdateConnection(ctx context.Context, orgID, id string, a Actor, name, region string) (Connection, error)
	DeleteConnection(ctx context.Context, orgID, id string, a Actor) error

	CreateDeployment(ctx context.Context, orgID string, a Actor, in DeploymentInput, runDomain string, jobs Jobs) (Deployment, string, error)
	ListDeployments(ctx context.Context, orgID, harnessID string) ([]Deployment, error)
	GetDeployment(ctx context.Context, orgID, id string) (DeploymentDetail, error)
	DestroyDeployment(ctx context.Context, orgID, id string, a Actor, jobs Jobs) error
	RetryDeployment(ctx context.Context, orgID, id string, a Actor, jobs Jobs) error
	CreateEndpointKey(ctx context.Context, orgID, deploymentID string, a Actor, label string, jobs Jobs) (EndpointKey, string, error)
	RevokeEndpointKey(ctx context.Context, orgID, deploymentID, keyID string, a Actor, jobs Jobs) error

	RecordHeartbeat(ctx context.Context, tokenHash string, hb Heartbeat) error
}

// ------------------------------------------------------------------ helpers

func randomToken(prefix string, n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return prefix + base64.RawURLEncoding.EncodeToString(b)
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

var slugUnsafe = regexp.MustCompile(`[^a-z0-9]+`)

// deploymentSlug is a DNS label: the harness name, the environment unless
// production, and a random suffix, at most 40 characters.
func deploymentSlug(harnessName, env string) string {
	base := strings.Trim(slugUnsafe.ReplaceAllString(strings.ToLower(harnessName), "-"), "-")
	if base == "" {
		base = "agent"
	}
	if len(base) > 24 {
		base = strings.Trim(base[:24], "-")
	}
	if env != "production" {
		base += "-" + env
	}
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return base + "-" + strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b))
}

func deploymentEvent(ctx context.Context, tx pgx.Tx, orgID, deploymentID, kind, message string, a Actor) error {
	var actorID *string
	if a.UserID != "" {
		actorID = &a.UserID
	}
	_, err := tx.Exec(ctx, `insert into deployment_events (id, org_id, deployment_id, kind, message, actor_id) values ($1, $2, $3, $4, $5, $6)`,
		newID(), orgID, deploymentID, kind, message, actorID)
	return err
}

// ------------------------------------------------------------------ connections

const connectionColumns = `c.id, c.provider, c.name, c.account_id, c.default_region, c.role_arn, c.status,
	c.last_checked_at, c.last_error,
	(select count(*) from deployments d where d.connection_id = c.id and d.status <> 'destroyed'),
	u.name, c.created_at`

func scanConnection(row pgx.Row) (Connection, error) {
	var c Connection
	err := row.Scan(&c.ID, &c.Provider, &c.Name, &c.AccountID, &c.DefaultRegion, &c.RoleArn, &c.Status,
		&c.LastCheckedAt, &c.LastError, &c.Deployments, &c.CreatedBy, &c.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, errNotFound
	}
	return c, err
}

func connectionByID(ctx context.Context, tx pgx.Tx, id string) (Connection, error) {
	return scanConnection(tx.QueryRow(ctx, `select `+connectionColumns+` from cloud_connections c
		left join users u on u.id = c.created_by where c.id = $1 and c.deleted_at is null`, id))
}

func (p pool) CreateConnection(ctx context.Context, orgID string, a Actor, name, accountID, region string) (Connection, error) {
	var c Connection
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		id := newID()
		if _, err := tx.Exec(ctx, `insert into cloud_connections (id, org_id, name, account_id, default_region, created_by)
			values ($1, $2, $3, $4, $5, $6)`, id, orgID, name, accountID, region, a.UserID); err != nil {
			if isUniqueViolation(err) {
				return errNameTaken
			}
			return err
		}
		if err := audit(ctx, tx, orgID, a, "connection.create", "connection:"+id, fmt.Sprintf("AWS account %s (%s)", accountID, name)); err != nil {
			return err
		}
		var err error
		c, err = connectionByID(ctx, tx, id)
		return err
	})
	return c, err
}

func (p pool) ListConnections(ctx context.Context, orgID string) ([]Connection, error) {
	var out []Connection
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `select `+connectionColumns+` from cloud_connections c
			left join users u on u.id = c.created_by where c.deleted_at is null order by c.created_at desc`)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Connection, error) { return scanConnection(r) })
		return err
	})
	return out, err
}

func (p pool) GetConnection(ctx context.Context, orgID, id string) (Connection, error) {
	var c Connection
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		var err error
		c, err = connectionByID(ctx, tx, id)
		return err
	})
	return c, err
}

// RecordConnectionCheck stores the outcome of a verification (checkErr nil
// means verified) and audits it.
func (p pool) RecordConnectionCheck(ctx context.Context, orgID, id string, a Actor, roleArn string, checkErr error) (Connection, error) {
	var c Connection
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		status, msg := "verified", ""
		if checkErr != nil {
			status, msg = "failed", checkErr.Error()
			if len(msg) > 500 {
				msg = msg[:500]
			}
		}
		tag, err := tx.Exec(ctx, `update cloud_connections set role_arn = $2, status = $3, last_checked_at = now(), last_error = nullif($4, '')
			where id = $1 and deleted_at is null`, id, roleArn, status, msg)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNotFound
		}
		summary := "verified " + roleArn
		if checkErr != nil {
			summary = "check failed: " + msg
		}
		if err := audit(ctx, tx, orgID, a, "connection.verify", "connection:"+id, summary); err != nil {
			return err
		}
		c, err = connectionByID(ctx, tx, id)
		return err
	})
	return c, err
}

// UpdateConnection renames a connection or changes its default region. A
// new region needs a fresh check (the check runs there), so the connection
// goes back to pending; the role ARN is kept so it can be re-verified.
func (p pool) UpdateConnection(ctx context.Context, orgID, id string, a Actor, name, region string) (Connection, error) {
	var c Connection
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		old, err := connectionByID(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update cloud_connections set name = $2, default_region = $3,
			status = case when default_region = $3 then status else 'pending' end,
			last_error = case when default_region = $3 then last_error else null end
			where id = $1 and deleted_at is null`, id, name, region); err != nil {
			if isUniqueViolation(err) {
				return errNameTaken
			}
			return err
		}
		var changes []string
		if old.Name != name {
			changes = append(changes, fmt.Sprintf("renamed %q to %q", old.Name, name))
		}
		if old.DefaultRegion != region {
			changes = append(changes, fmt.Sprintf("region %s to %s", old.DefaultRegion, region))
		}
		if len(changes) > 0 {
			if err := audit(ctx, tx, orgID, a, "connection.update", "connection:"+id, strings.Join(changes, ", ")); err != nil {
				return err
			}
		}
		c, err = connectionByID(ctx, tx, id)
		return err
	})
	return c, err
}

func (p pool) DeleteConnection(ctx context.Context, orgID, id string, a Actor) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		c, err := connectionByID(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Deployments > 0 {
			return errInUse
		}
		if _, err := tx.Exec(ctx, `update cloud_connections set deleted_at = now() where id = $1`, id); err != nil {
			return err
		}
		return audit(ctx, tx, orgID, a, "connection.delete", "connection:"+id, c.Name)
	})
}

// ------------------------------------------------------------------ deployments

const deploymentColumns = `d.id, d.harness_id, h.name, d.environment, d.version_number, d.connection_id, c.name,
	d.region, d.instance_type, d.slug, d.status, d.status_message, d.endpoint_url, d.last_heartbeat_at,
	d.last_heartbeat, d.outputs, u.name, d.created_at, d.updated_at`

const deploymentFrom = ` from deployments d
	join harnesses h on h.id = d.harness_id
	join cloud_connections c on c.id = d.connection_id
	left join users u on u.id = d.created_by`

func scanDeployment(row pgx.Row) (Deployment, error) {
	var d Deployment
	var hb, outs []byte
	err := row.Scan(&d.ID, &d.HarnessID, &d.HarnessName, &d.Environment, &d.Version, &d.ConnectionID, &d.ConnectionName,
		&d.Region, &d.InstanceType, &d.Slug, &d.Status, &d.StatusMessage, &d.EndpointURL, &d.LastHeartbeatAt,
		&hb, &outs, &d.CreatedBy, &d.CreatedAt, &d.UpdatedAt)
	if len(outs) > 0 {
		d.Outputs = outs
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return d, errNotFound
	}
	if len(hb) > 0 {
		d.Heartbeat = hb
	}
	return d, err
}

func deploymentByID(ctx context.Context, tx pgx.Tx, id string) (Deployment, error) {
	return scanDeployment(tx.QueryRow(ctx, `select `+deploymentColumns+deploymentFrom+` where d.id = $1`, id))
}

func newEndpointKey(ctx context.Context, tx pgx.Tx, orgID, deploymentID, label string, a Actor) (EndpointKey, string, error) {
	plain := randomToken("ohk_", 24)
	k := EndpointKey{ID: newID(), Label: label, Prefix: plain[:12]}
	err := tx.QueryRow(ctx, `insert into endpoint_keys (id, org_id, deployment_id, label, prefix, key_hash, created_by)
		values ($1, $2, $3, $4, $5, $6, $7) returning created_at`,
		k.ID, orgID, deploymentID, label, k.Prefix, sha256Hex(plain), a.UserID).Scan(&k.CreatedAt)
	return k, plain, err
}

// CreateDeployment records a deployment of an environment's current version,
// creates its first endpoint key (returned once, in the clear) and queues
// the deploy job, all in one transaction.
func (p pool) CreateDeployment(ctx context.Context, orgID string, a Actor, in DeploymentInput, runDomain string, jobs Jobs) (Deployment, string, error) {
	var d Deployment
	var key string
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		name, _, err := lockHarness(ctx, tx, in.HarnessID)
		if err != nil {
			return err
		}
		var versionID string
		var number int
		err = tx.QueryRow(ctx, `select v.id, v.number from harness_environments e join harness_versions v on v.id = e.version_id
			where e.harness_id = $1 and e.name = $2`, in.HarnessID, in.Environment).Scan(&versionID, &number)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNoVersion
		}
		if err != nil {
			return err
		}
		c, err := connectionByID(ctx, tx, in.ConnectionID)
		if err != nil {
			return err
		}
		if c.Status != "verified" {
			return errNotVerified
		}
		var live int
		if err := tx.QueryRow(ctx, `select count(*) from deployments where harness_id = $1 and environment = $2 and status <> 'destroyed'`,
			in.HarnessID, in.Environment).Scan(&live); err != nil {
			return err
		}
		if live > 0 {
			return errAlreadyDeployed
		}
		id, slug := newID(), deploymentSlug(name, in.Environment)
		url := "https://" + slug + "." + runDomain + "/v1"
		if _, err := tx.Exec(ctx, `insert into deployments (id, org_id, harness_id, environment, version_id, version_number,
				connection_id, region, instance_type, slug, endpoint_url, status_message, created_by)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'Queued', $12)`,
			id, orgID, in.HarnessID, in.Environment, versionID, number, in.ConnectionID, in.Region, in.InstanceType, slug, url, a.UserID); err != nil {
			return err
		}
		if _, key, err = newEndpointKey(ctx, tx, orgID, id, "Default", a); err != nil {
			return err
		}
		msg := fmt.Sprintf("v%d of %s to %s (%s, %s)", number, in.Environment, c.Name, in.Region, in.InstanceType)
		if err := deploymentEvent(ctx, tx, orgID, id, "created", msg, a); err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "deployment.create", "deployment:"+id, name+": "+msg); err != nil {
			return err
		}
		if err := jobs.Enqueue(ctx, tx, DeploymentJob{OrgID: orgID, DeploymentID: id, Action: "deploy"}); err != nil {
			return err
		}
		d, err = deploymentByID(ctx, tx, id)
		return err
	})
	return d, key, err
}

func (p pool) ListDeployments(ctx context.Context, orgID, harnessID string) ([]Deployment, error) {
	var out []Deployment
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		q := `select ` + deploymentColumns + deploymentFrom + ` where h.deleted_at is null`
		args := []any{}
		if harnessID != "" {
			q += ` and d.harness_id = $1`
			args = append(args, harnessID)
		}
		rows, err := tx.Query(ctx, q+` order by (d.status = 'destroyed'), d.created_at desc limit 200`, args...)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Deployment, error) { return scanDeployment(r) })
		return err
	})
	return out, err
}

func (p pool) GetDeployment(ctx context.Context, orgID, id string) (DeploymentDetail, error) {
	var out DeploymentDetail
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		d, err := deploymentByID(ctx, tx, id)
		if err != nil {
			return err
		}
		out.Deployment = d
		rows, err := tx.Query(ctx, `select e.kind, e.message, u.name, e.at from deployment_events e
			left join users u on u.id = e.actor_id where e.deployment_id = $1 order by e.at desc limit 100`, id)
		if err != nil {
			return err
		}
		if out.Events, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (DeploymentEvent, error) {
			var e DeploymentEvent
			return e, r.Scan(&e.Kind, &e.Message, &e.Actor, &e.At)
		}); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `select k.id, k.label, k.prefix, u.name, k.created_at, k.revoked_at from endpoint_keys k
			left join users u on u.id = k.created_by where k.deployment_id = $1 order by k.revoked_at is not null, k.created_at desc`, id)
		if err != nil {
			return err
		}
		if out.Keys, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (EndpointKey, error) {
			var k EndpointKey
			return k, r.Scan(&k.ID, &k.Label, &k.Prefix, &k.CreatedBy, &k.CreatedAt, &k.RevokedAt)
		}); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `select to_char(day, 'YYYY-MM-DD'), requests, errors, tokens_in, tokens_out, latency_ms
			from usage_daily where deployment_id = $1 and day > current_date - 30 order by day desc`, id)
		if err != nil {
			return err
		}
		out.Usage, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (UsageDay, error) {
			var u UsageDay
			var hist []int64
			if err := r.Scan(&u.Day, &u.Requests, &u.Errors, &u.TokensIn, &u.TokensOut, &hist); err != nil {
				return u, err
			}
			u.P95Ms = percentileBound(hist, 0.95)
			return u, nil
		})
		return err
	})
	if out.Events == nil {
		out.Events = []DeploymentEvent{}
	}
	if out.Keys == nil {
		out.Keys = []EndpointKey{}
	}
	if out.Usage == nil {
		out.Usage = []UsageDay{}
	}
	return out, err
}

// liveDeployment locks a deployment that has not been destroyed.
func liveDeployment(ctx context.Context, tx pgx.Tx, id string) (Deployment, error) {
	if _, err := tx.Exec(ctx, `select 1 from deployments where id = $1 for update`, id); err != nil {
		return Deployment{}, err
	}
	d, err := deploymentByID(ctx, tx, id)
	if err != nil {
		return d, err
	}
	if d.Status == "destroyed" || d.Status == "destroying" {
		return d, errGone
	}
	return d, nil
}

func (p pool) DestroyDeployment(ctx context.Context, orgID, id string, a Actor, jobs Jobs) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		d, err := liveDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update deployments set status = 'destroying', status_message = 'Queued for removal', updated_at = now() where id = $1`, id); err != nil {
			return err
		}
		if err := deploymentEvent(ctx, tx, orgID, id, "destroy_requested", "", a); err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "deployment.destroy", "deployment:"+id, d.HarnessName+" ("+d.Environment+")"); err != nil {
			return err
		}
		return jobs.Enqueue(ctx, tx, DeploymentJob{OrgID: orgID, DeploymentID: id, Action: "destroy"})
	})
}

var errNotFailed = errors.New("deployment has not failed")

// RetryDeployment re-queues a failed deployment's deploy job; every step is
// idempotent, so it picks up from whatever exists.
func (p pool) RetryDeployment(ctx context.Context, orgID, id string, a Actor, jobs Jobs) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		d, err := liveDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if d.Status != "failed" {
			return errNotFailed
		}
		// Retry whichever step failed: a removal that failed is removed again.
		action, status, msg := "deploy", "pending", "Queued for retry"
		if strings.HasPrefix(d.StatusMessage, "destroy:") {
			action, status, msg = "destroy", "destroying", "Queued for removal"
		}
		if _, err := tx.Exec(ctx, `update deployments set status = $2, status_message = $3, updated_at = now() where id = $1`, id, status, msg); err != nil {
			return err
		}
		if err := deploymentEvent(ctx, tx, orgID, id, "retry_requested", action, a); err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "deployment.retry", "deployment:"+id, d.HarnessName+" ("+d.Environment+"): "+action); err != nil {
			return err
		}
		return jobs.Enqueue(ctx, tx, DeploymentJob{OrgID: orgID, DeploymentID: id, Action: action})
	})
}

func (p pool) CreateEndpointKey(ctx context.Context, orgID, deploymentID string, a Actor, label string, jobs Jobs) (EndpointKey, string, error) {
	var k EndpointKey
	var plain string
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		if _, err := liveDeployment(ctx, tx, deploymentID); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(ctx, `select count(*) from endpoint_keys where deployment_id = $1 and revoked_at is null`, deploymentID).Scan(&n); err != nil {
			return err
		}
		if n >= 20 {
			return errInUse
		}
		var err error
		if k, plain, err = newEndpointKey(ctx, tx, orgID, deploymentID, label, a); err != nil {
			return err
		}
		if err := deploymentEvent(ctx, tx, orgID, deploymentID, "key_created", label+" ("+k.Prefix+"…)", a); err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "endpoint_key.create", "deployment:"+deploymentID, label+" ("+k.Prefix+"…)"); err != nil {
			return err
		}
		return jobs.Enqueue(ctx, tx, DeploymentJob{OrgID: orgID, DeploymentID: deploymentID, Action: "sync_secret"})
	})
	return k, plain, err
}

func (p pool) RevokeEndpointKey(ctx context.Context, orgID, deploymentID, keyID string, a Actor, jobs Jobs) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		if _, err := liveDeployment(ctx, tx, deploymentID); err != nil {
			return err
		}
		var label, prefix string
		err := tx.QueryRow(ctx, `update endpoint_keys set revoked_at = now() where id = $1 and deployment_id = $2 and revoked_at is null
			returning label, prefix`, keyID, deploymentID).Scan(&label, &prefix)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if err := deploymentEvent(ctx, tx, orgID, deploymentID, "key_revoked", label+" ("+prefix+"…)", a); err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "endpoint_key.revoke", "deployment:"+deploymentID, label+" ("+prefix+"…)"); err != nil {
			return err
		}
		return jobs.Enqueue(ctx, tx, DeploymentJob{OrgID: orgID, DeploymentID: deploymentID, Action: "sync_secret"})
	})
}

// ------------------------------------------------------------------ heartbeats

// latencyBucketsMs mirrors runtime/heartbeat.go's latencyBounds.
var latencyBucketsMs = []int64{100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000}

// Heartbeat is what an agent sends (runtime.Heartbeat).
type Heartbeat struct {
	Version         string    `json:"version"`
	Agent           string    `json:"agent"`
	InstanceID      string    `json:"instanceId"`
	StartedAt       time.Time `json:"startedAt"`
	UptimeSeconds   int64     `json:"uptimeSeconds"`
	PeriodSeconds   int64     `json:"periodSeconds"`
	Ready           bool      `json:"ready"`
	LatencyBoundsMs []int64   `json:"latencyBoundsMs"`
	Requests        int64     `json:"requests"`
	Errors          int64     `json:"errors"`
	TokensIn        int64     `json:"tokensIn"`
	TokensOut       int64     `json:"tokensOut"`
	LatencyMs       []int64   `json:"latencyMs"`
}

// percentileBound returns the upper bound of the latency bucket holding the
// q-th percentile, or nil if there is no data or it is in the open bucket.
func percentileBound(hist []int64, q float64) *int64 {
	var total int64
	for _, n := range hist {
		total += n
	}
	if total == 0 {
		return nil
	}
	target := int64(float64(total)*q + 0.999999)
	var seen int64
	for i, n := range hist {
		seen += n
		if seen >= target {
			if i < len(latencyBucketsMs) {
				v := latencyBucketsMs[i]
				return &v
			}
			return nil
		}
	}
	return nil
}

var errHeartbeatTooSoon = errors.New("heartbeat too soon")

// RecordHeartbeat places a heartbeat by its token, then updates the
// deployment and adds the counters to today's usage in that org.
func (p pool) RecordHeartbeat(ctx context.Context, tokenHash string, hb Heartbeat) error {
	var orgID, deploymentID string
	err := p.QueryRow(ctx, `select org_id, deployment_id from deployment_tokens where token_hash = $1`, tokenHash).Scan(&orgID, &deploymentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	if err != nil {
		return err
	}
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		var status string
		var last *time.Time
		err := tx.QueryRow(ctx, `select status, last_heartbeat_at from deployments where id = $1 for update`, deploymentID).Scan(&status, &last)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if status == "destroyed" {
			return errGone
		}
		if last != nil && time.Since(*last) < 20*time.Second {
			return errHeartbeatTooSoon
		}
		info, _ := json.Marshal(map[string]any{
			"version": hb.Version, "instanceId": hb.InstanceID, "ready": hb.Ready,
			"uptimeSeconds": hb.UptimeSeconds, "startedAt": hb.StartedAt,
		})
		if _, err := tx.Exec(ctx, `update deployments set last_heartbeat_at = now(), last_heartbeat = $2::jsonb where id = $1`, deploymentID, string(info)); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			insert into usage_daily (org_id, deployment_id, day, requests, errors, tokens_in, tokens_out, latency_ms)
			values ($1, $2, (now() at time zone 'utc')::date, $3, $4, $5, $6, $7)
			on conflict (deployment_id, day) do update set
				requests = usage_daily.requests + excluded.requests,
				errors = usage_daily.errors + excluded.errors,
				tokens_in = usage_daily.tokens_in + excluded.tokens_in,
				tokens_out = usage_daily.tokens_out + excluded.tokens_out,
				latency_ms = (select array_agg(coalesce(a, 0) + coalesce(b, 0) order by i)
					from unnest(usage_daily.latency_ms, excluded.latency_ms) with ordinality as t(a, b, i))`,
			orgID, deploymentID, hb.Requests, hb.Errors, hb.TokensIn, hb.TokensOut, hb.LatencyMs)
		return err
	})
}
