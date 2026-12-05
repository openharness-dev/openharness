package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"openharness/spec"
)

func TestCanonicalize(t *testing.T) {
	// Partial specs layer over the defaults, and key order does not matter.
	a, shaA, problems, err := canonicalize([]byte(`{"name":"agent-a","description":"x"}`))
	if err != nil || len(problems) > 0 {
		t.Fatalf("valid partial spec: %v %v", err, problems)
	}
	_, shaB, _, _ := canonicalize([]byte(`{"description":"x","name":"agent-a"}`))
	if shaA != shaB {
		t.Fatal("same spec, different key order, different hash")
	}
	var s spec.Spec
	if err := json.Unmarshal(a, &s); err != nil || s.Name != "agent-a" || s.Server.Port == 0 {
		t.Fatalf("canonical spec lost defaults: %v %+v", err, s.Server)
	}
	if _, _, problems, _ := canonicalize([]byte(`{"name":"not a valid name!"}`)); len(problems) == 0 {
		t.Fatal("invalid name accepted")
	}
	if _, _, problems, _ := canonicalize([]byte(`not json`)); len(problems) == 0 {
		t.Fatal("malformed JSON accepted")
	}
}

func TestCleanName(t *testing.T) {
	for in, ok := range map[string]bool{"Support bot": true, "  trimmed  ": true, "": false, "   ": false,
		strings.Repeat("x", 65): false, "tab\tname": false, "ünïcödé ✓": true} {
		if _, got := cleanName(in); got != ok {
			t.Errorf("cleanName(%q) = %v, want %v", in, got, ok)
		}
	}
}

func TestNewIDIsUUIDv7(t *testing.T) {
	a, b := newID(), newID()
	if !idPattern.MatchString(a) || a[14] != '7' || a == b {
		t.Fatalf("ids %s %s", a, b)
	}
	ts := strings.ReplaceAll(a[:13], "-", "")
	var ms int64
	fmt.Sscanf(ts, "%x", &ms)
	if d := time.Since(time.UnixMilli(ms)); d < 0 || d > time.Minute {
		t.Fatalf("timestamp in id is off by %v", d)
	}
}

// TestRealDatabaseHarnesses drives the harness API end to end over HTTP with
// real tokens and a migrated Postgres: roles, drafts, conflicts, versions,
// environments, deletes, cross-org isolation and the audit trail.
func TestRealDatabaseHarnesses(t *testing.T) {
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

	k := newTestKeys(t)
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil)), started: time.Now(),
		store: pool{p}, harnesses: pool{p}, builds: &fakeBuilds{}, verifier: NewVerifier(k.srv.URL, testIssuer)}
	h := s.Handler()

	// Two orgs; A has an owner, a developer and a viewer, B has its own owner.
	users := map[string]string{}
	for _, u := range []string{"owner", "dev", "viewer", "bowner"} {
		users[u] = newID()
		if _, err := p.Exec(ctx, `insert into users (id, name, email, email_verified) values ($1, $2, $3, true)`,
			users[u], "T "+u, u+"-"+users[u]+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	orgA, orgB := newID(), newID()
	if _, err := p.Exec(ctx, `insert into organizations (id, name, slug) values ($1, 'A', $1), ($2, 'B', $2)`, orgA, orgB); err != nil {
		t.Fatal(err)
	}
	for _, m := range [][3]string{{orgA, "owner", "owner"}, {orgA, "dev", "developer"}, {orgA, "viewer", "viewer"}, {orgB, "bowner", "owner"}} {
		if _, err := p.Exec(ctx, `insert into members (id, organization_id, user_id, role) values ($1, $2, $3, $4)`, newID(), m[0], users[m[1]], m[2]); err != nil {
			t.Fatal(err)
		}
	}

	call := func(who, method, path string, body any) (int, map[string]any) {
		t.Helper()
		var rd io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rd = bytes.NewReader(b)
		}
		req := httptest.NewRequest(method, path, rd)
		pl := validPayload(time.Now())
		pl["sub"] = users[who]
		req.Header.Set("Authorization", "Bearer "+k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, pl))
		req.Header.Set("X-Client-Ip", "203.0.113.7")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	expect := func(code int, out map[string]any, want int, what string) {
		t.Helper()
		if code != want {
			t.Fatalf("%s: got %d %v, want %d", what, code, out, want)
		}
	}
	base := "/v1/orgs/" + orgA + "/harnesses"

	code, out := call("viewer", "POST", base, map[string]any{"name": "Support bot"})
	expect(code, out, 403, "viewer creates")
	code, out = call("dev", "POST", base, map[string]any{"name": "Support bot", "preset": "support"})
	expect(code, out, 201, "developer creates from preset")
	id := out["id"].(string)
	rev := int(out["revision"].(float64))
	code, out = call("owner", "POST", base, map[string]any{"name": "support BOT"})
	expect(code, out, 409, "duplicate name (case-insensitive)")
	code, out = call("dev", "POST", base, map[string]any{"name": "x", "preset": "nope"})
	expect(code, out, 400, "unknown preset")

	code, out = call("viewer", "GET", base, nil)
	expect(code, out, 200, "viewer lists")
	if n := len(out["harnesses"].([]any)); n != 1 {
		t.Fatalf("list has %d harnesses", n)
	}
	code, out = call("viewer", "GET", base+"/"+id, nil)
	expect(code, out, 200, "viewer reads")
	draft := out["draft"].(map[string]any)
	if draft["name"] != "support-agent" && draft["name"] == nil {
		t.Fatalf("draft = %v", draft)
	}

	// Drafts: stale revisions conflict, the right one saves.
	draft["description"] = "edited"
	code, out = call("viewer", "PUT", base+"/"+id+"/draft", map[string]any{"spec": draft, "revision": rev})
	expect(code, out, 403, "viewer saves draft")
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": draft, "revision": rev + 5})
	expect(code, out, 409, "stale revision")
	if out["error"].(map[string]any)["code"] != "draft_conflict" {
		t.Fatalf("conflict body = %v", out)
	}
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": draft, "revision": rev})
	expect(code, out, 200, "save draft")
	rev = int(out["revision"].(float64))
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": "not an object", "revision": rev})
	expect(code, out, 400, "non-object draft")

	// Versions: an invalid draft can't be frozen; identical drafts aren't re-frozen.
	bad := map[string]any{"name": "has spaces!"}
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": bad, "revision": rev})
	expect(code, out, 200, "save invalid draft")
	rev = int(out["revision"].(float64))
	code, out = call("dev", "POST", base+"/"+id+"/versions", map[string]any{"message": "nope"})
	expect(code, out, 422, "version from invalid draft")
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": draft, "revision": rev})
	expect(code, out, 200, "fix draft")
	rev = int(out["revision"].(float64))
	code, out = call("dev", "POST", base+"/"+id+"/versions", map[string]any{"message": "first"})
	expect(code, out, 201, "version 1")
	if out["number"].(float64) != 1 || len(out["sha256"].(string)) != 64 {
		t.Fatalf("v1 = %v", out)
	}
	code, out = call("dev", "POST", base+"/"+id+"/versions", map[string]any{"message": "again"})
	expect(code, out, 409, "unchanged draft")
	draft["description"] = "second"
	code, out = call("dev", "PUT", base+"/"+id+"/draft", map[string]any{"spec": draft, "revision": rev})
	expect(code, out, 200, "edit draft")
	code, out = call("dev", "POST", base+"/"+id+"/versions", map[string]any{"message": "second"})
	expect(code, out, 201, "version 2")

	code, out = call("viewer", "GET", base+"/"+id+"/versions/1", nil)
	expect(code, out, 200, "read v1")
	if out["spec"].(map[string]any)["description"] != "edited" {
		t.Fatalf("v1 spec = %v", out["spec"])
	}
	code, out = call("viewer", "GET", base+"/"+id+"/versions/9", nil)
	expect(code, out, 404, "missing version")
	code, out = call("dev", "POST", base+"/"+id+"/versions/1/restore", nil)
	expect(code, out, 200, "restore v1")
	code, out = call("dev", "GET", base+"/"+id, nil)
	if out["draft"].(map[string]any)["description"] != "edited" || len(out["versions"].([]any)) != 2 {
		t.Fatalf("after restore = %v", out)
	}

	// Environments: developers promote to dev and staging, only owners/admins to production.
	code, out = call("dev", "PUT", base+"/"+id+"/environments/staging", map[string]any{"version": 1})
	expect(code, out, 204, "developer → staging")
	code, out = call("dev", "PUT", base+"/"+id+"/environments/production", map[string]any{"version": 2})
	expect(code, out, 403, "developer → production")
	code, out = call("owner", "PUT", base+"/"+id+"/environments/production", map[string]any{"version": 2})
	expect(code, out, 204, "owner → production")
	code, out = call("owner", "PUT", base+"/"+id+"/environments/production", map[string]any{"version": 7})
	expect(code, out, 404, "promote a missing version")
	code, out = call("owner", "PUT", base+"/"+id+"/environments/qa", map[string]any{"version": 1})
	expect(code, out, 404, "unknown environment")
	code, out = call("viewer", "GET", base+"/"+id, nil)
	if envs := out["environments"].(map[string]any); envs["staging"] != 1.0 || envs["production"] != 2.0 {
		t.Fatalf("environments = %v", envs)
	}

	// Builds: developers build saved versions; viewers can list but not build or download.
	vb := base + "/" + id + "/versions/2/builds"
	code, out = call("viewer", "POST", vb, map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 403, "viewer builds")
	code, out = call("dev", "POST", vb, map[string]any{"os": "", "arch": "amd64"})
	expect(code, out, 400, "build without os")
	code, out = call("dev", "POST", base+"/"+id+"/versions/9/builds", map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 404, "build a missing version")
	code, out = call("dev", "POST", vb, map[string]any{"os": "linux", "arch": "arm64", "docker": true})
	expect(code, out, 201, "build v2")
	b := out["build"].(map[string]any)
	if b["version"] != 2.0 || b["sha256"] != strings.Repeat("ab", 32) || b["createdBy"] != "T dev" || out["downloadUrl"] == "" {
		t.Fatalf("build = %v", out)
	}
	buildID := b["id"].(string)
	code, out = call("viewer", "GET", base+"/"+id+"/builds", nil)
	expect(code, out, 200, "viewer lists builds")
	if l := out["builds"].([]any); len(l) != 1 {
		t.Fatalf("builds = %v", l)
	}
	code, out = call("viewer", "POST", base+"/"+id+"/builds/"+buildID+"/link", nil)
	expect(code, out, 403, "viewer relinks")
	code, out = call("dev", "POST", base+"/"+id+"/builds/"+buildID+"/link", nil)
	expect(code, out, 200, "relink")
	code, out = call("dev", "POST", base+"/"+id+"/builds/"+newID()+"/link", nil)
	expect(code, out, 404, "relink a missing build")
	code, out = call("bowner", "GET", "/v1/orgs/"+orgB+"/harnesses/"+id+"/builds", nil)
	if code == 200 && len(out["builds"].([]any)) != 0 {
		t.Fatalf("B sees A's builds: %v", out)
	}
	code, out = call("bowner", "POST", "/v1/orgs/"+orgB+"/harnesses/"+id+"/builds/"+buildID+"/link", nil)
	expect(code, out, 404, "B relinks A's build")
	fb := s.builds.(*fakeBuilds)
	fb.gone = true
	code, out = call("dev", "POST", base+"/"+id+"/builds/"+buildID+"/link", nil)
	expect(code, out, 410, "relink an evicted build")

	// Draft builds (the editor's Build step) are recorded without a version.
	code, out = call("dev", "POST", base+"/"+id+"/draft/builds", map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 201, "build the draft")
	if out["build"].(map[string]any)["version"] != nil {
		t.Fatalf("draft build has a version: %v", out)
	}

	// A build that outlasts one request: 202, nothing recorded, ask again.
	fb.slow, buildWait = true, 50*time.Millisecond
	code, out = call("dev", "POST", vb, map[string]any{"os": "windows", "arch": "amd64"})
	expect(code, out, 202, "slow build")
	fb.slow = false
	code, out = call("dev", "POST", vb, map[string]any{"os": "windows", "arch": "amd64"})
	expect(code, out, 201, "asking again")
	code, out = call("viewer", "GET", base+"/"+id+"/builds", nil)
	if n := len(out["builds"].([]any)); n != 3 {
		t.Fatalf("builds recorded = %d, want 3", n)
	}

	// Download quota: binaries for one harness per org; more builds of that
	// harness are fine, another harness is refused until the first is deleted.
	s.downloadLimit = 1
	code, out = call("dev", "POST", vb, map[string]any{"os": "darwin", "arch": "arm64"})
	expect(code, out, 201, "another build of the same harness")
	code, out = call("dev", "POST", base, map[string]any{"name": "Second bot", "preset": "support"})
	expect(code, out, 201, "second harness")
	second := out["id"].(string)
	code, out = call("dev", "POST", base+"/"+second+"/draft/builds", map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 403, "second harness over the quota")
	if e := out["error"].(map[string]any); e["code"] != "download_limit" || e["limit"] != 1.0 {
		t.Fatalf("quota error = %v", out)
	}
	code, out = call("dev", "POST", base+"/"+second+"/versions", map[string]any{"message": "v1"})
	expect(code, out, 201, "version of the second harness")
	code, out = call("dev", "POST", base+"/"+second+"/versions/1/builds", map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 403, "version build over the quota")
	s.downloadLimit = 2
	code, out = call("dev", "POST", base+"/"+second+"/versions/1/builds", map[string]any{"os": "linux", "arch": "amd64"})
	expect(code, out, 201, "within a larger quota")
	s.downloadLimit = 0
	code, out = call("dev", "DELETE", base+"/"+second, nil)
	expect(code, out, 204, "delete the second harness")

	// Another org: not a member of A (404), and A's harness is invisible via B's path.
	code, out = call("bowner", "GET", base+"/"+id, nil)
	expect(code, out, 404, "outsider reads A's harness")
	code, out = call("bowner", "GET", "/v1/orgs/"+orgB+"/harnesses/"+id, nil)
	expect(code, out, 404, "A's harness through B's org")
	code, out = call("bowner", "PUT", "/v1/orgs/"+orgB+"/harnesses/"+id+"/draft", map[string]any{"spec": draft, "revision": 1, "force": true})
	expect(code, out, 404, "write A's harness through B's org")

	// Rename and delete; a deleted harness's name can be reused.
	code, out = call("dev", "PATCH", base+"/"+id, map[string]any{"name": "Support agent"})
	expect(code, out, 204, "rename")
	code, out = call("dev", "DELETE", base+"/"+id, nil)
	expect(code, out, 204, "delete")
	code, out = call("dev", "GET", base+"/"+id, nil)
	expect(code, out, 404, "read deleted")
	code, out = call("dev", "POST", base, map[string]any{"name": "Support agent"})
	expect(code, out, 201, "reuse deleted name")

	// Versions are immutable even to the tenant role inside the right org.
	for _, stmt := range []string{
		`update harness_versions set message = 'tampered' where harness_id = $1`,
		`delete from harness_versions where harness_id = $1`,
	} {
		tx, err := p.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, orgA)
		_, _ = tx.Exec(ctx, `set local role openharness_tenant`)
		if _, err := tx.Exec(ctx, stmt, id); err == nil {
			t.Errorf("tenant role ran %q", stmt)
		}
		_ = tx.Rollback(ctx)
	}

	// Audit trail, with the forwarded client IP.
	code, out = call("owner", "GET", "/v1/orgs/"+orgA+"/audit-events?limit=50", nil)
	expect(code, out, 200, "audit")
	seen := map[string]bool{}
	for _, e := range out["events"].([]any) {
		ev := e.(map[string]any)
		seen[ev["action"].(string)] = true
		if ev["ip"] != "203.0.113.7" {
			t.Fatalf("audit event without client IP: %v", ev)
		}
	}
	for _, a := range []string{"harness.create", "version.create", "version.restore", "environment.promote", "harness.update", "harness.delete", "build.create"} {
		if !seen[a] {
			t.Errorf("audit log missing %s (have %v)", a, seen)
		}
	}
}

type fakeBuilds struct{ gone, slow bool }

func (f *fakeBuilds) Build(ctx context.Context, spec json.RawMessage, goos, goarch string, docker bool) (Artifact, error) {
	if f.slow {
		<-ctx.Done()
		return Artifact{}, fmt.Errorf("build service: %w", ctx.Err())
	}
	if !json.Valid(spec) {
		return Artifact{}, errors.New("bad spec")
	}
	return Artifact{Key: strings.Repeat("cd", 32), Filename: "agent-" + goos + "-" + goarch + ".tar.gz", Sha256: strings.Repeat("ab", 32),
		Size: 1234, Signature: "untrusted comment: x\n", BuildMs: 5, DownloadURL: "/dl/x/agent", SignatureURL: "/dl/x/agent.minisig",
		ExpiresAt: time.Now().Add(10 * time.Minute)}, nil
}

func (f *fakeBuilds) Link(_ context.Context, key string) (Artifact, error) {
	if f.gone {
		return Artifact{}, errArtifactGone
	}
	return Artifact{Key: key, DownloadURL: "/dl/y/agent", SignatureURL: "/dl/y/agent.minisig", ExpiresAt: time.Now().Add(10 * time.Minute)}, nil
}
