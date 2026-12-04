package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type fakeDB struct {
	err  error
	migs int
}

func (f fakeDB) Ping(context.Context) error { return f.err }
func (f fakeDB) AppliedMigrations(context.Context) (int, error) {
	return f.migs, nil
}

func newServer(db *fakeDB) *Server {
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil)), started: time.Now(), version: "test", commit: "abc"}
	if db != nil {
		s.db, s.migs = db, db
	}
	return s
}

func get(t *testing.T, h http.Handler, path string, hdr map[string]string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest("GET", path, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec, body
}

func TestHealthzNeverTouchesDB(t *testing.T) {
	h := newServer(&fakeDB{err: errors.New("down")}).Handler()
	rec, body := get(t, h, "/healthz", nil)
	if rec.Code != 200 || body["status"] != "ok" {
		t.Fatalf("healthz = %d %v", rec.Code, body)
	}
}

func TestReadyz(t *testing.T) {
	for name, tc := range map[string]struct {
		db   *fakeDB
		code int
		want string
	}{
		"ok":             {&fakeDB{}, 200, "ok"},
		"db down":        {&fakeDB{err: errors.New("dial tcp: refused")}, 503, "down"},
		"not configured": {nil, 503, "not_configured"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, body := get(t, newServer(tc.db).Handler(), "/readyz", nil)
			if rec.Code != tc.code || body["db"] != tc.want {
				t.Fatalf("readyz = %d %v", rec.Code, body)
			}
		})
	}
}

func TestStatusHidesDriverErrors(t *testing.T) {
	rec, _ := get(t, newServer(&fakeDB{err: errors.New("password authentication failed for user neon")}).Handler(), "/v1/status", nil)
	if strings.Contains(rec.Body.String(), "password") || strings.Contains(rec.Body.String(), "neon") {
		t.Fatalf("status leaked driver error: %s", rec.Body.String())
	}
	_, body := get(t, newServer(&fakeDB{migs: 3}).Handler(), "/v1/status", nil)
	db := body["db"].(map[string]any)
	if db["status"] != "ok" || db["migrations"] != float64(3) || body["version"] != "test" {
		t.Fatalf("status = %v", body)
	}
}

func TestRequestIDAndHeaders(t *testing.T) {
	h := newServer(nil).Handler()
	rec, _ := get(t, h, "/healthz", map[string]string{"X-Request-Id": "web-1234abcd"})
	if rec.Header().Get("X-Request-Id") != "web-1234abcd" {
		t.Fatalf("well-formed request id not propagated: %q", rec.Header().Get("X-Request-Id"))
	}
	rec, _ = get(t, h, "/healthz", map[string]string{"X-Request-Id": "<script>"})
	if id := rec.Header().Get("X-Request-Id"); id == "<script>" || len(id) != 24 {
		t.Fatalf("bad request id should be replaced, got %q", id)
	}
	for _, k := range []string{"X-Content-Type-Options", "X-Frame-Options", "Content-Security-Policy", "Cache-Control"} {
		if rec.Header().Get(k) == "" {
			t.Errorf("missing %s", k)
		}
	}
}

func TestUnknownRouteAndMethod(t *testing.T) {
	h := newServer(nil).Handler()
	if rec, body := get(t, h, "/v1/nope", nil); rec.Code != 404 || body["error"] == nil {
		t.Fatalf("unknown route = %d %v", rec.Code, body)
	}
	req := httptest.NewRequest("POST", "/v1/status", strings.NewReader("{}"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /v1/status = %d, want 405", rec.Code)
	}
}

// TestRealDatabase runs against Postgres when TEST_DATABASE_URL is set (CI
// provides one with migrations applied); it is skipped otherwise.
func TestRealDatabase(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	p, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	s := &Server{db: pool{p}, migs: pool{p}, log: slog.New(slog.NewTextHandler(io.Discard, nil)), started: time.Now()}
	rec, body := get(t, s.Handler(), "/v1/status", nil)
	db := body["db"].(map[string]any)
	if rec.Code != 200 || db["status"] != "ok" {
		t.Fatalf("status against real DB = %d %v", rec.Code, body)
	}
	if n, ok := db["migrations"].(float64); !ok || n < 1 {
		t.Fatalf("expected at least one applied migration, got %v", db["migrations"])
	}
}

// TestRealDatabaseTenancy checks the store and row-level security against a
// migrated Postgres: one org can never read another org's audit events, and
// the audit log cannot be written without the org set, or changed at all.
func TestRealDatabaseTenancy(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	p, err := newTestPool(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	st := pool{p}

	suffix := time.Now().Format("150405.000000")
	id := func(n int) string {
		return fmt.Sprintf("0190b%03d-%s-7000-8000-%012d", n, "0000", time.Now().UnixNano()%1e12+int64(n))
	}
	userID, a, b := id(1), id(2), id(3)
	mustExec := func(sql string, args ...any) {
		t.Helper()
		if _, err := p.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	mustExec(`insert into users (id, name, email, email_verified) values ($1, 'T', $2, true)`, userID, "t-"+suffix+"@example.test")
	mustExec(`insert into organizations (id, name, slug) values ($1, 'A', $2), ($3, 'B', $4)`, a, "a-"+suffix, b, "b-"+suffix)
	mustExec(`insert into members (id, organization_id, user_id, role) values ($1, $2, $3, 'admin')`, id(4), a, userID)
	for i, org := range []string{a, b} {
		tx, err := p.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, org)
		_, _ = tx.Exec(ctx, `set local role openharness_tenant`)
		if _, err := tx.Exec(ctx, `insert into audit_events (id, org_id, action, resource) values ($1, $2, 'test', 'r')`, id(10+i), org); err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}

	if role, _ := st.RoleOf(ctx, a, userID); role != "admin" {
		t.Fatalf("RoleOf(a) = %q", role)
	}
	if role, _ := st.RoleOf(ctx, b, userID); role != "" {
		t.Fatalf("RoleOf(b) = %q, want not a member", role)
	}
	ms, err := st.Memberships(ctx, userID)
	if err != nil || len(ms) != 1 || ms[0].OrgID != a {
		t.Fatalf("Memberships = %v %v", ms, err)
	}
	for _, org := range []string{a, b} {
		events, err := st.AuditEvents(ctx, org, "", 50)
		if err != nil {
			t.Fatal(err)
		}
		if len(events) != 1 {
			t.Fatalf("org %s sees %d events, want exactly its own 1", org, len(events))
		}
	}
	// As the tenant role without app.org_id: nothing visible, nothing
	// insertable. (Checked as that role because CI connects as a superuser,
	// which bypasses RLS; the app always switches role, see inOrg.)
	asTenant := func(fn func(tx pgx.Tx)) {
		t.Helper()
		tx, err := p.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		if _, err := tx.Exec(ctx, `set local role openharness_tenant`); err != nil {
			t.Fatal(err)
		}
		fn(tx)
	}
	asTenant(func(tx pgx.Tx) {
		var n int
		if err := tx.QueryRow(ctx, `select count(*) from audit_events where org_id in ($1, $2)`, a, b).Scan(&n); err != nil || n != 0 {
			t.Fatalf("unscoped read saw %d rows (%v), want 0", n, err)
		}
	})
	asTenant(func(tx pgx.Tx) {
		if _, err := tx.Exec(ctx, `insert into audit_events (id, org_id, action, resource) values ($1, $2, 'x', 'r')`, id(30), a); err == nil {
			t.Fatal("unscoped insert succeeded")
		}
	})
	// Scoped to org a: other orgs' rows stay invisible, and the log is
	// append-only (no update or delete privilege, and no policy for them).
	asTenant(func(tx pgx.Tx) {
		_, _ = tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, a)
		var n int
		if err := tx.QueryRow(ctx, `select count(*) from audit_events where org_id = $1`, b).Scan(&n); err != nil || n != 0 {
			t.Fatalf("org a read %d of org b's rows (%v), want 0", n, err)
		}
		if _, err := tx.Exec(ctx, `insert into audit_events (id, org_id, action, resource) values ($1, $2, 'x', 'r')`, id(31), b); err == nil {
			t.Fatal("org a inserted a row for org b")
		}
	})
	asTenant(func(tx pgx.Tx) {
		_, _ = tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, a)
		if _, err := tx.Exec(ctx, `update audit_events set action = 'tampered' where org_id = $1`, a); err == nil {
			t.Fatal("update succeeded")
		}
	})
	asTenant(func(tx pgx.Tx) {
		_, _ = tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, a)
		if _, err := tx.Exec(ctx, `delete from audit_events where org_id = $1`, a); err == nil {
			t.Fatal("delete succeeded")
		}
	})
}
