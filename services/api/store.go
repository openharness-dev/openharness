package main

import (
	"context"
	"errors"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
)

// Membership is one org a user belongs to.
type Membership struct {
	OrgID string `json:"id"`
	Name  string `json:"name"`
	Slug  string `json:"slug"`
	Role  string `json:"role"`
}

// AuditEvent is one row of an org's audit log.
type AuditEvent struct {
	ID        string    `json:"id"`
	Action    string    `json:"action"`
	Resource  string    `json:"resource"`
	Summary   *string   `json:"summary"`
	ActorID   *string   `json:"actorId"`
	ActorName *string   `json:"actorName"`
	IP        *string   `json:"ip"`
	UserAgent *string   `json:"userAgent"`
	At        time.Time `json:"at"`
}

// Store is the data the API reads; tests use a fake.
type Store interface {
	// RoleOf returns the user's role in the org, or "" if not a member.
	RoleOf(ctx context.Context, orgID, userID string) (string, error)
	Memberships(ctx context.Context, userID string) ([]Membership, error)
	// AuditEvents returns up to limit events older than the event id before
	// (ids are UUIDv7, so they sort by time); before == "" starts at the newest.
	AuditEvents(ctx context.Context, orgID, before string, limit int) ([]AuditEvent, error)
}

func (p pool) RoleOf(ctx context.Context, orgID, userID string) (string, error) {
	var role string
	err := p.QueryRow(ctx,
		`select role from members where organization_id = $1 and user_id = $2`, orgID, userID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return role, err
}

func (p pool) Memberships(ctx context.Context, userID string) ([]Membership, error) {
	rows, err := p.Query(ctx, `
		select o.id, o.name, o.slug, m.role
		from members m join organizations o on o.id = m.organization_id
		where m.user_id = $1 order by o.name`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Membership, error) {
		var m Membership
		err := r.Scan(&m.OrgID, &m.Name, &m.Slug, &m.Role)
		return m, err
	})
}

// inOrg runs fn in a read-only transaction scoped to one org, as the
// openharness_tenant role: row-level security on tenant tables only shows
// that org's rows.
func (p pool) inOrg(ctx context.Context, orgID string, fn func(pgx.Tx) error) error {
	return p.inOrgTx(ctx, orgID, false, fn)
}

// orgUUID is the only shape of org id that may be written into SQL text.
var orgUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// tenantBegin starts a transaction already scoped to the org and running as
// the tenant role (so row-level security applies even if the connection's
// role could bypass it). It is one simple-protocol message, so the database
// is reached once instead of three times (BEGIN, the org, the role): each
// trip costs the full network distance to the database.
func tenantBegin(orgID string, write bool) (string, error) {
	if !orgUUID.MatchString(orgID) {
		return "", errNotFound
	}
	mode := "read only"
	if write {
		mode = "read write"
	}
	return "begin " + mode + "; select set_config('app.org_id', '" + orgID + "', true), set_config('role', 'openharness_tenant', true)", nil
}

func (p pool) AuditEvents(ctx context.Context, orgID, before string, limit int) ([]AuditEvent, error) {
	var events []AuditEvent
	err := p.inOrg(ctx, orgID, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `
			select a.id, a.action, a.resource, a.summary, a.actor_id, u.name, a.ip, a.user_agent, a.at
			from audit_events a left join users u on u.id = a.actor_id
			where ($1 = '' or a.id < $1)
			order by a.id desc limit $2`, before, limit)
		if err != nil {
			return err
		}
		events, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (AuditEvent, error) {
			var e AuditEvent
			err := r.Scan(&e.ID, &e.Action, &e.Resource, &e.Summary, &e.ActorID, &e.ActorName, &e.IP, &e.UserAgent, &e.At)
			return e, err
		})
		return err
	})
	return events, err
}
