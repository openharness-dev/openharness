package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeStore struct {
	roles  map[string]string // orgID|userID -> role
	events []AuditEvent
	err    error
}

func (f *fakeStore) RoleOf(_ context.Context, orgID, userID string) (string, error) {
	return f.roles[orgID+"|"+userID], f.err
}
func (f *fakeStore) Memberships(_ context.Context, userID string) ([]Membership, error) {
	var out []Membership
	for k, role := range f.roles {
		if k[37:] == userID {
			out = append(out, Membership{OrgID: k[:36], Name: "Org", Slug: "org", Role: role})
		}
	}
	return out, f.err
}
func (f *fakeStore) AuditEvents(_ context.Context, orgID, before string, limit int) ([]AuditEvent, error) {
	var out []AuditEvent
	for _, e := range f.events {
		if before == "" || e.ID < before {
			out = append(out, e)
		}
		if len(out) == limit {
			break
		}
	}
	return out, f.err
}

const (
	orgA = "0190a000-0000-7000-8000-00000000000a"
	orgB = "0190a000-0000-7000-8000-00000000000b"
)

func authedServer(t *testing.T, store *fakeStore) (*Server, func(sub string) map[string]string) {
	t.Helper()
	k := newTestKeys(t)
	s := newServer(nil)
	s.store = store
	s.verifier = NewVerifier(k.srv.URL, testIssuer)
	bearer := func(sub string) map[string]string {
		p := validPayload(time.Now())
		p["sub"] = sub
		return map[string]string{"Authorization": "Bearer " + k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, p)}
	}
	return s, bearer
}

func TestAuthRequired(t *testing.T) {
	s, _ := authedServer(t, &fakeStore{})
	for _, path := range []string{"/v1/me", "/v1/orgs/" + orgA + "/audit-events"} {
		rec, body := get(t, s.Handler(), path, nil)
		if rec.Code != http.StatusUnauthorized || rec.Header().Get("WWW-Authenticate") == "" {
			t.Errorf("%s without token = %d %v", path, rec.Code, body)
		}
		rec, _ = get(t, s.Handler(), path, map[string]string{"Authorization": "Bearer forged.token.here"})
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s with forged token = %d", path, rec.Code)
		}
	}
	// Not configured: 503, never an open door.
	bare := newServer(nil)
	if rec, _ := get(t, bare.Handler(), "/v1/me", nil); rec.Code != http.StatusServiceUnavailable {
		t.Errorf("unconfigured /v1/me = %d", rec.Code)
	}
}

func TestMe(t *testing.T) {
	s, bearer := authedServer(t, &fakeStore{roles: map[string]string{orgA + "|user-1": "admin"}})
	rec, body := get(t, s.Handler(), "/v1/me", bearer("user-1"))
	if rec.Code != 200 {
		t.Fatalf("/v1/me = %d %v", rec.Code, body)
	}
	orgs := body["orgs"].([]any)
	if len(orgs) != 1 || orgs[0].(map[string]any)["role"] != "admin" {
		t.Fatalf("orgs = %v", orgs)
	}
	if body["user"].(map[string]any)["id"] != "user-1" {
		t.Fatalf("user = %v", body["user"])
	}
}

func TestAuditEventsAccess(t *testing.T) {
	store := &fakeStore{roles: map[string]string{
		orgA + "|owner-1":  "owner",
		orgA + "|viewer-1": "viewer",
		orgA + "|bill-1":   "billing",
	}}
	for i := 5; i > 0; i-- {
		store.events = append(store.events, AuditEvent{ID: fmt.Sprintf("0190a000-0000-7000-8000-00000000000%d", i), Action: "org.update", At: time.Now()})
	}
	s, bearer := authedServer(t, store)
	h := s.Handler()

	cases := []struct {
		user, org string
		code      int
	}{
		{"owner-1", orgA, 200},
		{"viewer-1", orgA, 403},
		{"bill-1", orgA, 403},
		{"owner-1", orgB, 404},  // not a member: indistinguishable from no org
		{"stranger", orgA, 404}, // ditto
		{"owner-1", "not-an-id", 404},
	}
	for _, c := range cases {
		rec, body := get(t, h, "/v1/orgs/"+c.org+"/audit-events", bearer(c.user))
		if rec.Code != c.code {
			t.Errorf("%s on %s = %d %v, want %d", c.user, c.org, rec.Code, body, c.code)
		}
	}

	rec, body := get(t, h, "/v1/orgs/"+orgA+"/audit-events?limit=2", bearer("owner-1"))
	if rec.Code != 200 || len(body["events"].([]any)) != 2 || body["next"] != "0190a000-0000-7000-8000-000000000004" {
		t.Fatalf("page 1 = %d %v", rec.Code, body)
	}
	rec, body = get(t, h, "/v1/orgs/"+orgA+"/audit-events?limit=2&before="+body["next"].(string), bearer("owner-1"))
	if rec.Code != 200 || len(body["events"].([]any)) != 2 {
		t.Fatalf("page 2 = %d %v", rec.Code, body)
	}
	for _, q := range []string{"limit=0", "limit=500", "limit=x", "before=drop-table"} {
		if rec, _ := get(t, h, "/v1/orgs/"+orgA+"/audit-events?"+q, bearer("owner-1")); rec.Code != 400 {
			t.Errorf("?%s = %d, want 400", q, rec.Code)
		}
	}
}

func TestStoreErrorsAreGeneric(t *testing.T) {
	s, bearer := authedServer(t, &fakeStore{err: errors.New("pq: password authentication failed for user neondb_owner")})
	rec, body := get(t, s.Handler(), "/v1/me", bearer("user-1"))
	if rec.Code != 500 || fmt.Sprint(body) != "map[error:map[code:internal message:something went wrong]]" {
		t.Fatalf("got %d %v", rec.Code, body)
	}
}

func TestCatalogAndValidate(t *testing.T) {
	s, bearer := authedServer(t, &fakeStore{})
	rec, body := get(t, s.Handler(), "/v1/catalog", bearer("user-1"))
	if rec.Code != 200 || len(body["components"].([]any)) != 14 || body["defaults"] == nil {
		t.Fatalf("catalog = %d %v", rec.Code, body)
	}
	post := func(payload string) (int, map[string]any) {
		req := httptest.NewRequest("POST", "/v1/validate", strings.NewReader(payload))
		for k, v := range bearer("user-1") {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	if code, out := post(`{"spec":{"name":"ok-agent"}}`); code != 200 || len(out["errors"].([]any)) != 0 {
		t.Fatalf("valid spec = %d %v", code, out)
	}
	if code, out := post(`{"spec":{"name":"bad name!"}}`); code != 200 || len(out["errors"].([]any)) == 0 {
		t.Fatalf("invalid spec = %d %v", code, out)
	}
	if code, _ := post(`{"spec":"nope"}`); code != 400 {
		t.Fatalf("non-object spec = %d", code)
	}
	if rec, _ := get(t, s.Handler(), "/v1/catalog", nil); rec.Code != 401 {
		t.Fatalf("catalog without token = %d", rec.Code)
	}
}
