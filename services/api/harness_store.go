package main

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Harnesses: a named spec per org with an autosaved draft, immutable
// numbered versions, and dev/staging/production pointers to versions. Every
// query runs in an org-scoped transaction as openharness_tenant (see inOrg),
// so row-level security confines it to one org; writes lock the harness row
// first so drafts, version numbers and environments change one at a time.

var (
	errNotFound  = errors.New("not found")
	errNameTaken = errors.New("name taken")
	errUnchanged = errors.New("unchanged since the latest version")
)

// draftConflict is returned when the draft changed since the caller loaded it.
type draftConflict struct {
	Revision  int       `json:"revision"`
	UpdatedBy *string   `json:"updatedBy"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (draftConflict) Error() string { return "draft changed since it was loaded" }

// invalidSpec is returned when a spec fails spec.Validate.
type invalidSpec struct{ Problems []string }

func (invalidSpec) Error() string { return "spec is not valid" }

type HarnessSummary struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   string         `json:"description"`
	Revision      int            `json:"revision"`
	UpdatedAt     time.Time      `json:"updatedAt"`
	UpdatedBy     *string        `json:"updatedBy"`
	CreatedAt     time.Time      `json:"createdAt"`
	LatestVersion *int           `json:"latestVersion"`
	Environments  map[string]int `json:"environments"`
}

type VersionSummary struct {
	Number    int       `json:"number"`
	Message   string    `json:"message"`
	Sha256    string    `json:"sha256"`
	CreatedBy *string   `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
}

type Version struct {
	VersionSummary
	Spec json.RawMessage `json:"spec"`
}

type Environment struct {
	Name      string    `json:"name"`
	Version   int       `json:"version"`
	UpdatedBy *string   `json:"updatedBy"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type HarnessDetail struct {
	HarnessSummary
	Draft           json.RawMessage  `json:"draft"`
	Versions        []VersionSummary `json:"versions"`
	EnvironmentList []Environment    `json:"environmentList"`
}

// Actor is who is acting, for audit events and "updated by" columns.
type Actor struct {
	UserID    string
	IP        string
	UserAgent string
}

// Canonicalizer turns a raw spec into its canonical JSON and SHA-256, or
// reports why it is not valid (spec.Parse + spec.Validate).
type Canonicalizer func(raw []byte) (canonical []byte, sha string, problems []string, err error)

// HarnessStore is the harness data the API reads and writes.
type HarnessStore interface {
	ListHarnesses(ctx context.Context, orgID string) ([]HarnessSummary, error)
	CreateHarness(ctx context.Context, orgID string, a Actor, name, description string, draft []byte) (HarnessSummary, error)
	GetHarness(ctx context.Context, orgID, id string) (HarnessDetail, error)
	UpdateHarness(ctx context.Context, orgID, id string, a Actor, name, description *string) error
	DeleteHarness(ctx context.Context, orgID, id string, a Actor) error
	SaveDraft(ctx context.Context, orgID, id string, a Actor, draft []byte, revision int, force bool) (HarnessSummary, error)
	CreateVersion(ctx context.Context, orgID, id string, a Actor, message string, canon Canonicalizer) (VersionSummary, error)
	GetVersion(ctx context.Context, orgID, id string, number int) (Version, error)
	RestoreVersion(ctx context.Context, orgID, id string, a Actor, number int) (HarnessSummary, error)
	SetEnvironment(ctx context.Context, orgID, id string, a Actor, env string, number int) error
	RecordBuild(ctx context.Context, orgID, harnessID string, a Actor, number int, goos, goarch string, docker bool, art Artifact) (BuildRecord, error)
	ListBuilds(ctx context.Context, orgID, harnessID string) ([]BuildRecord, error)
	GetBuild(ctx context.Context, orgID, harnessID, buildID string) (BuildRecord, error)
	OtherDownloadedHarnesses(ctx context.Context, orgID, harnessID string) (int, error)
}

// newID returns a UUIDv7 (time-ordered), matching the web app's ids.
func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	var ts [8]byte
	binary.BigEndian.PutUint64(ts[:], uint64(time.Now().UnixMilli()))
	copy(b[0:6], ts[2:8]) // 48-bit millisecond timestamp
	b[6] = b[6]&0x0f | 0x70
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

// inOrgTx is inOrg with a choice of read-only or read-write.
func (p pool) inOrgTx(ctx context.Context, orgID string, write bool, fn func(pgx.Tx) error) error {
	mode := pgx.ReadOnly
	if write {
		mode = pgx.ReadWrite
	}
	return pgx.BeginTxFunc(ctx, p.Pool, pgx.TxOptions{AccessMode: mode}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, orgID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `set local role openharness_tenant`); err != nil {
			return err
		}
		return fn(tx)
	})
}

func audit(ctx context.Context, tx pgx.Tx, orgID string, a Actor, action, resource, summary string) error {
	_, err := tx.Exec(ctx, `
		insert into audit_events (id, org_id, actor_id, action, resource, summary, ip, user_agent)
		values ($1, $2, $3, $4, $5, nullif($6, ''), nullif($7, ''), nullif($8, ''))`,
		newID(), orgID, a.UserID, action, resource, summary, a.IP, a.UserAgent)
	return err
}

const summaryColumns = `
	h.id, h.name, h.description, h.draft_revision, h.draft_updated_at, u.name, h.created_at,
	(select max(v.number) from harness_versions v where v.harness_id = h.id),
	coalesce((select jsonb_object_agg(e.name, v.number) from harness_environments e
	          join harness_versions v on v.id = e.version_id where e.harness_id = h.id), '{}'::jsonb)`

func scanSummary(row pgx.Row) (HarnessSummary, error) {
	var h HarnessSummary
	var envs []byte
	err := row.Scan(&h.ID, &h.Name, &h.Description, &h.Revision, &h.UpdatedAt, &h.UpdatedBy, &h.CreatedAt, &h.LatestVersion, &envs)
	if err != nil {
		return h, err
	}
	h.Environments = map[string]int{}
	err = json.Unmarshal(envs, &h.Environments)
	return h, err
}

func (p pool) ListHarnesses(ctx context.Context, orgID string) ([]HarnessSummary, error) {
	var out []HarnessSummary
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `select `+summaryColumns+`
			from harnesses h left join users u on u.id = h.draft_updated_by
			where h.deleted_at is null order by h.draft_updated_at desc limit 500`)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (HarnessSummary, error) { return scanSummary(r) })
		return err
	})
	return out, err
}

func summaryByID(ctx context.Context, tx pgx.Tx, id string) (HarnessSummary, error) {
	h, err := scanSummary(tx.QueryRow(ctx, `select `+summaryColumns+`
		from harnesses h left join users u on u.id = h.draft_updated_by
		where h.id = $1 and h.deleted_at is null`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return h, errNotFound
	}
	return h, err
}

// lockHarness locks a live harness row for the rest of the transaction.
func lockHarness(ctx context.Context, tx pgx.Tx, id string) (name string, revision int, err error) {
	err = tx.QueryRow(ctx, `select name, draft_revision from harnesses where id = $1 and deleted_at is null for update`, id).
		Scan(&name, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, errNotFound
	}
	return name, revision, err
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func (p pool) CreateHarness(ctx context.Context, orgID string, a Actor, name, description string, draft []byte) (HarnessSummary, error) {
	var h HarnessSummary
	id := newID()
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			insert into harnesses (id, org_id, name, description, draft_spec, draft_updated_by, created_by)
			values ($1, $2, $3, $4, $5::jsonb, $6, $6)`, id, orgID, name, description, string(draft), a.UserID)
		if isUniqueViolation(err) {
			return errNameTaken
		}
		if err != nil {
			return err
		}
		if err := audit(ctx, tx, orgID, a, "harness.create", "harness:"+id, name); err != nil {
			return err
		}
		h, err = summaryByID(ctx, tx, id)
		return err
	})
	return h, err
}

func (p pool) GetHarness(ctx context.Context, orgID, id string) (HarnessDetail, error) {
	var d HarnessDetail
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		var err error
		if d.HarnessSummary, err = summaryByID(ctx, tx, id); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `select draft_spec from harnesses where id = $1`, id).Scan(&d.Draft); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
			select v.number, v.message, v.spec_sha256, u.name, v.created_at
			from harness_versions v left join users u on u.id = v.created_by
			where v.harness_id = $1 order by v.number desc`, id)
		if err != nil {
			return err
		}
		if d.Versions, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (VersionSummary, error) {
			var v VersionSummary
			err := r.Scan(&v.Number, &v.Message, &v.Sha256, &v.CreatedBy, &v.CreatedAt)
			return v, err
		}); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `
			select e.name, v.number, u.name, e.updated_at
			from harness_environments e join harness_versions v on v.id = e.version_id
			left join users u on u.id = e.updated_by
			where e.harness_id = $1
			order by array_position(array['dev','staging','production'], e.name)`, id)
		if err != nil {
			return err
		}
		d.EnvironmentList, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (Environment, error) {
			var e Environment
			err := r.Scan(&e.Name, &e.Version, &e.UpdatedBy, &e.UpdatedAt)
			return e, err
		})
		return err
	})
	if d.Versions == nil {
		d.Versions = []VersionSummary{}
	}
	if d.EnvironmentList == nil {
		d.EnvironmentList = []Environment{}
	}
	return d, err
}

func (p pool) UpdateHarness(ctx context.Context, orgID, id string, a Actor, name, description *string) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		old, _, err := lockHarness(ctx, tx, id)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `update harnesses set name = coalesce($2, name), description = coalesce($3, description) where id = $1`,
			id, name, description)
		if isUniqueViolation(err) {
			return errNameTaken
		}
		if err != nil {
			return err
		}
		summary := "details updated"
		if name != nil && *name != old {
			summary = old + " → " + *name
		}
		return audit(ctx, tx, orgID, a, "harness.update", "harness:"+id, summary)
	})
}

func (p pool) DeleteHarness(ctx context.Context, orgID, id string, a Actor) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		name, _, err := lockHarness(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `update harnesses set deleted_at = now() where id = $1`, id); err != nil {
			return err
		}
		return audit(ctx, tx, orgID, a, "harness.delete", "harness:"+id, name)
	})
}

func (p pool) SaveDraft(ctx context.Context, orgID, id string, a Actor, draft []byte, revision int, force bool) (HarnessSummary, error) {
	var h HarnessSummary
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		_, current, err := lockHarness(ctx, tx, id)
		if err != nil {
			return err
		}
		if !force && revision != current {
			var c draftConflict
			if err := tx.QueryRow(ctx, `
				select h.draft_revision, u.name, h.draft_updated_at
				from harnesses h left join users u on u.id = h.draft_updated_by where h.id = $1`, id).
				Scan(&c.Revision, &c.UpdatedBy, &c.UpdatedAt); err != nil {
				return err
			}
			return c
		}
		// Drafts autosave every few seconds, so they are not audited.
		if _, err := tx.Exec(ctx, `
			update harnesses set draft_spec = $2::jsonb, draft_revision = draft_revision + 1,
			       draft_updated_at = now(), draft_updated_by = $3
			where id = $1`, id, string(draft), a.UserID); err != nil {
			return err
		}
		h, err = summaryByID(ctx, tx, id)
		return err
	})
	return h, err
}

func (p pool) CreateVersion(ctx context.Context, orgID, id string, a Actor, message string, canon Canonicalizer) (VersionSummary, error) {
	var v VersionSummary
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		if _, _, err := lockHarness(ctx, tx, id); err != nil {
			return err
		}
		var draft []byte
		if err := tx.QueryRow(ctx, `select draft_spec from harnesses where id = $1`, id).Scan(&draft); err != nil {
			return err
		}
		spec, sha, problems, err := canon(draft)
		if err != nil {
			return err
		}
		if len(problems) > 0 {
			return invalidSpec{Problems: problems}
		}
		var latestSha *string
		var latest int
		err = tx.QueryRow(ctx, `select number, spec_sha256 from harness_versions where harness_id = $1 order by number desc limit 1`, id).
			Scan(&latest, &latestSha)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if latestSha != nil && *latestSha == sha {
			return errUnchanged
		}
		v = VersionSummary{Number: latest + 1, Message: message, Sha256: sha}
		if err := tx.QueryRow(ctx, `
			insert into harness_versions (id, org_id, harness_id, number, spec, spec_sha256, message, created_by)
			values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) returning created_at`,
			newID(), orgID, id, v.Number, string(spec), sha, message, a.UserID).Scan(&v.CreatedAt); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `select name from users where id = $1`, a.UserID).Scan(&v.CreatedBy); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		return audit(ctx, tx, orgID, a, "version.create", "harness:"+id, fmt.Sprintf("v%d %s", v.Number, message))
	})
	return v, err
}

func (p pool) GetVersion(ctx context.Context, orgID, id string, number int) (Version, error) {
	var v Version
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			select v.number, v.message, v.spec_sha256, u.name, v.created_at, v.spec
			from harness_versions v join harnesses h on h.id = v.harness_id and h.deleted_at is null
			left join users u on u.id = v.created_by
			where v.harness_id = $1 and v.number = $2`, id, number).
			Scan(&v.Number, &v.Message, &v.Sha256, &v.CreatedBy, &v.CreatedAt, &v.Spec)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		return err
	})
	return v, err
}

func (p pool) RestoreVersion(ctx context.Context, orgID, id string, a Actor, number int) (HarnessSummary, error) {
	var h HarnessSummary
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		if _, _, err := lockHarness(ctx, tx, id); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `
			update harnesses h set draft_spec = v.spec, draft_revision = h.draft_revision + 1,
			       draft_updated_at = now(), draft_updated_by = $3
			from harness_versions v where h.id = $1 and v.harness_id = h.id and v.number = $2`, id, number, a.UserID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNotFound
		}
		if err := audit(ctx, tx, orgID, a, "version.restore", "harness:"+id, fmt.Sprintf("v%d restored as the draft", number)); err != nil {
			return err
		}
		h, err = summaryByID(ctx, tx, id)
		return err
	})
	return h, err
}

func (p pool) SetEnvironment(ctx context.Context, orgID, id string, a Actor, env string, number int) error {
	return p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		if _, _, err := lockHarness(ctx, tx, id); err != nil {
			return err
		}
		var versionID string
		err := tx.QueryRow(ctx, `select id from harness_versions where harness_id = $1 and number = $2`, id, number).Scan(&versionID)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			insert into harness_environments (id, org_id, harness_id, name, version_id, updated_by)
			values ($1, $2, $3, $4, $5, $6)
			on conflict (harness_id, name) do update
			  set version_id = excluded.version_id, updated_by = excluded.updated_by, updated_at = now()`,
			newID(), orgID, id, env, versionID, a.UserID); err != nil {
			return err
		}
		return audit(ctx, tx, orgID, a, "environment.promote", "harness:"+id, fmt.Sprintf("%s → v%d", env, number))
	})
}

// ------------------------------------------------------------------ builds

type BuildRecord struct {
	ID        string    `json:"id"`
	Version   *int      `json:"version"` // nil: a build of the draft
	OS        string    `json:"os"`
	Arch      string    `json:"arch"`
	Docker    bool      `json:"docker"`
	Filename  string    `json:"filename"`
	Sha256    string    `json:"sha256"`
	Size      int64     `json:"size"`
	Signature string    `json:"signature"`
	BuildMs   int64     `json:"buildMs"`
	CreatedBy *string   `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
	key       string
}

const buildColumns = `b.id, b.version_number, b.os, b.arch, b.docker, b.filename, b.sha256, b.size, b.signature, b.build_ms, u.name, b.created_at, b.artifact_key`

func scanBuild(row pgx.Row) (BuildRecord, error) {
	var b BuildRecord
	err := row.Scan(&b.ID, &b.Version, &b.OS, &b.Arch, &b.Docker, &b.Filename, &b.Sha256, &b.Size, &b.Signature, &b.BuildMs, &b.CreatedBy, &b.CreatedAt, &b.key)
	return b, err
}

// RecordBuild stores a finished build of a version and audits it.
func (p pool) RecordBuild(ctx context.Context, orgID, harnessID string, a Actor, number int, goos, goarch string, docker bool, art Artifact) (BuildRecord, error) {
	var b BuildRecord
	err := p.inOrgTx(ctx, orgID, true, func(tx pgx.Tx) error {
		// number 0 is a build of the draft: no version row.
		var versionID *string
		var versionNumber *int
		if number > 0 {
			var vid string
			err := tx.QueryRow(ctx, `
				select v.id from harness_versions v join harnesses h on h.id = v.harness_id and h.deleted_at is null
				where v.harness_id = $1 and v.number = $2`, harnessID, number).Scan(&vid)
			if errors.Is(err, pgx.ErrNoRows) {
				return errNotFound
			}
			if err != nil {
				return err
			}
			versionID, versionNumber = &vid, &number
		}
		id := newID()
		if _, err := tx.Exec(ctx, `
			insert into builds (id, org_id, harness_id, version_id, version_number, os, arch, docker,
			                    artifact_key, filename, sha256, size, signature, build_ms, created_by)
			values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
			id, orgID, harnessID, versionID, versionNumber, goos, goarch, docker,
			art.Key, art.Filename, art.Sha256, art.Size, art.Signature, art.BuildMs, a.UserID); err != nil {
			return err
		}
		kind := goos + "/" + goarch
		if docker {
			kind += " + Docker"
		}
		what := fmt.Sprintf("v%d", number)
		if number == 0 {
			what = "draft"
		}
		if err := audit(ctx, tx, orgID, a, "build.create", "harness:"+harnessID, fmt.Sprintf("%s for %s (sha256 %s…)", what, kind, art.Sha256[:12])); err != nil {
			return err
		}
		var err error
		b, err = scanBuild(tx.QueryRow(ctx, `select `+buildColumns+` from builds b left join users u on u.id = b.created_by where b.id = $1`, id))
		return err
	})
	return b, err
}

func (p pool) ListBuilds(ctx context.Context, orgID, harnessID string) ([]BuildRecord, error) {
	var out []BuildRecord
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `select `+buildColumns+`
			from builds b join harnesses h on h.id = b.harness_id and h.deleted_at is null
			left join users u on u.id = b.created_by
			where b.harness_id = $1 order by b.created_at desc limit 50`, harnessID)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (BuildRecord, error) { return scanBuild(r) })
		return err
	})
	return out, err
}

func (p pool) GetBuild(ctx context.Context, orgID, harnessID, buildID string) (BuildRecord, error) {
	var b BuildRecord
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		var err error
		b, err = scanBuild(tx.QueryRow(ctx, `select `+buildColumns+`
			from builds b join harnesses h on h.id = b.harness_id and h.deleted_at is null
			left join users u on u.id = b.created_by
			where b.harness_id = $1 and b.id = $2`, harnessID, buildID))
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		return err
	})
	return b, err
}

// OtherDownloadedHarnesses counts the org's other live harnesses that have
// at least one build: the download quota (MAX_DOWNLOADABLE_HARNESSES).
// Deleting a harness frees its place.
func (p pool) OtherDownloadedHarnesses(ctx context.Context, orgID, harnessID string) (int, error) {
	var n int
	err := p.inOrgTx(ctx, orgID, false, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `select count(distinct b.harness_id) from builds b
			join harnesses h on h.id = b.harness_id and h.deleted_at is null
			where b.harness_id <> $1`, harnessID).Scan(&n)
	})
	return n, err
}
