package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// recordingVerifier stands in for AWS: it checks the token's subject and
// accepts any role in the connection's account.
type recordingVerifier struct {
	mu      sync.Mutex
	issuer  *OIDCIssuer
	subject string
	region  string
	err     error
}

func (v *recordingVerifier) VerifyAWS(_ context.Context, roleArn, region, token string) (string, error) {
	claims, err := verifyToken(token, v.issuer.jwk())
	if err != nil {
		return "", err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	v.subject = claims["sub"].(string)
	v.region = region
	if v.err != nil {
		return "", v.err
	}
	return strings.Split(roleArn, ":")[4], nil
}

// TestRealDatabaseDeployments drives connections, deployments, endpoint keys,
// queued jobs and heartbeats over HTTP against a migrated Postgres.
func TestRealDatabaseDeployments(t *testing.T) {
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
	jobs, err := NewRiverJobs(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	issuer, _, _ := NewOIDCIssuer(testIssuer+"/oidc", "")
	verifier := &recordingVerifier{issuer: issuer}

	k := newTestKeys(t)
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil)), started: time.Now(),
		store: pool{p}, harnesses: pool{p}, deploys: pool{p}, jobs: jobs, oidc: issuer, cloud: verifier,
		runDomain: "run.example.test", workerToken: "worker-secret", verifier: NewVerifier(k.srv.URL, testIssuer)}
	h := s.Handler()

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
		if who != "" {
			pl := validPayload(time.Now())
			pl["sub"] = users[who]
			req.Header.Set("Authorization", "Bearer "+k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, pl))
		}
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
	errCode := func(out map[string]any) any { return out["error"].(map[string]any)["code"] }

	// A harness with v1 on staging and production, nothing on dev.
	base := "/v1/orgs/" + orgA
	code, out := call("dev", "POST", base+"/harnesses", map[string]any{"name": "Support Bot", "preset": "support"})
	expect(code, out, 201, "create harness")
	hid := out["id"].(string)
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/versions", map[string]any{"message": "v1"})
	expect(code, out, 201, "version")
	for _, env := range []string{"staging", "production"} {
		code, out = call("owner", "PUT", base+"/harnesses/"+hid+"/environments/"+env, map[string]any{"version": 1})
		expect(code, out, 204, "promote "+env)
	}

	// Connections: owners and admins manage them.
	conn := map[string]any{"name": "Main AWS", "accountId": "123456789012", "defaultRegion": "eu-west-1"}
	code, out = call("dev", "POST", base+"/connections", conn)
	expect(code, out, 403, "developer creates a connection")
	code, out = call("owner", "POST", base+"/connections", map[string]any{"name": "x", "accountId": "12345", "defaultRegion": "eu-west-1"})
	expect(code, out, 400, "bad account id")
	code, out = call("owner", "POST", base+"/connections", conn)
	expect(code, out, 201, "create connection")
	cid := out["id"].(string)
	if out["status"] != "pending" {
		t.Fatalf("new connection = %v", out)
	}
	code, out = call("owner", "POST", base+"/connections", conn)
	expect(code, out, 409, "duplicate connection name")

	code, out = call("owner", "GET", base+"/connections/"+cid+"/template", nil)
	expect(code, out, 200, "template")
	tpl := out["template"].(string)
	if !strings.Contains(tpl, `"app.example.test/oidc:sub": "org:`+orgA+`:connection:`+cid+`"`) {
		t.Fatalf("template subject missing:\n%s", tpl)
	}

	dep := map[string]any{"environment": "staging", "connectionId": cid, "region": "eu-west-1", "instanceType": "t4g.small"}
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", dep)
	expect(code, out, 409, "deploy before verifying")
	if errCode(out) != "connection_not_verified" {
		t.Fatalf("error = %v", out)
	}

	// Verify: a role in another account fails; the right one is verified with
	// a token for exactly this connection.
	code, out = call("owner", "POST", base+"/connections/"+cid+"/verify", map[string]any{"roleArn": "arn:aws:iam::999999999999:role/OpenHarnessDeployer-x"})
	expect(code, out, 200, "verify wrong account")
	if out["status"] != "failed" || !strings.Contains(out["lastError"].(string), "999999999999") {
		t.Fatalf("wrong-account check = %v", out)
	}
	code, out = call("owner", "POST", base+"/connections/"+cid+"/verify", map[string]any{"roleArn": "not an arn"})
	expect(code, out, 400, "malformed ARN")
	code, out = call("owner", "POST", base+"/connections/"+cid+"/verify", map[string]any{"roleArn": "arn:aws:iam::123456789012:role/OpenHarnessDeployer-x"})
	expect(code, out, 200, "verify")
	if out["status"] != "verified" || verifier.subject != "org:"+orgA+":connection:"+cid {
		t.Fatalf("verified = %v (token subject %q)", out, verifier.subject)
	}

	// Changing the default region re-checks the existing role there (no new
	// stack): a region the account blocks fails, an allowed one verifies.
	code, out = call("dev", "PATCH", base+"/connections/"+cid, map[string]any{"defaultRegion": "ap-south-1"})
	expect(code, out, 403, "developer edits a connection")
	code, out = call("owner", "PATCH", base+"/connections/"+cid, map[string]any{"defaultRegion": "mars-1"})
	expect(code, out, 400, "bad region")
	verifier.mu.Lock()
	verifier.err = errors.New("UnauthorizedOperation: explicit deny in a service control policy")
	verifier.mu.Unlock()
	code, out = call("owner", "PATCH", base+"/connections/"+cid, map[string]any{"defaultRegion": "ap-south-1"})
	expect(code, out, 200, "region the account blocks")
	if out["status"] != "failed" || out["defaultRegion"] != "ap-south-1" || verifier.region != "ap-south-1" || !strings.Contains(out["lastError"].(string), "service control policy") {
		t.Fatalf("blocked region = %v (checked in %q)", out, verifier.region)
	}
	verifier.mu.Lock()
	verifier.err = nil
	verifier.mu.Unlock()
	code, out = call("owner", "PATCH", base+"/connections/"+cid, map[string]any{"defaultRegion": "eu-west-1", "name": "Main AWS"})
	expect(code, out, 200, "allowed region and rename")
	if out["status"] != "verified" || out["defaultRegion"] != "eu-west-1" || out["name"] != "Main AWS" || verifier.region != "eu-west-1" {
		t.Fatalf("allowed region = %v (checked in %q)", out, verifier.region)
	}

	// Deployments: developers deploy dev and staging, only owners/admins production.
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", map[string]any{"environment": "production", "connectionId": cid, "region": "eu-west-1", "instanceType": "t3.small"})
	expect(code, out, 403, "developer deploys production")
	code, out = call("viewer", "POST", base+"/harnesses/"+hid+"/deployments", dep)
	expect(code, out, 403, "viewer deploys")
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", map[string]any{"environment": "staging", "connectionId": cid, "region": "eu-west-1", "instanceType": "m5.24xlarge"})
	expect(code, out, 400, "instance type outside Starter")
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", map[string]any{"environment": "dev", "connectionId": cid, "region": "eu-west-1", "instanceType": "t3.micro"})
	expect(code, out, 409, "environment without a version")
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", dep)
	expect(code, out, 201, "deploy staging")
	d := out["deployment"].(map[string]any)
	did := d["id"].(string)
	apiKey := out["apiKey"].(string)
	if !strings.HasPrefix(apiKey, "ohk_") || d["status"] != "pending" || !strings.HasPrefix(d["slug"].(string), "support-bot-staging-") ||
		d["endpointUrl"] != "https://"+d["slug"].(string)+".run.example.test/v1" || d["version"] != 1.0 {
		t.Fatalf("deployment = %v key=%q", d, apiKey)
	}
	code, out = call("dev", "POST", base+"/harnesses/"+hid+"/deployments", dep)
	expect(code, out, 409, "second staging deployment")

	// Several cloud accounts per org, even from the same provider: production
	// goes to a second AWS account while staging stays on the first.
	code, out = call("owner", "POST", base+"/connections", map[string]any{"name": "Prod AWS", "accountId": "210987654321", "defaultRegion": "us-east-1"})
	expect(code, out, 201, "second connection")
	cid2 := out["id"].(string)
	code, out = call("owner", "POST", base+"/connections/"+cid2+"/verify", map[string]any{"roleArn": "arn:aws:iam::210987654321:role/OpenHarnessDeployer-y"})
	if code != 200 || out["status"] != "verified" || verifier.subject != "org:"+orgA+":connection:"+cid2 {
		t.Fatalf("verify second connection: %d %v (subject %q)", code, out, verifier.subject)
	}
	code, out = call("owner", "POST", base+"/connections", map[string]any{"name": "Same account, other region", "accountId": "123456789012", "defaultRegion": "ap-south-1"})
	expect(code, out, 201, "second connection to the same account")
	code, out = call("owner", "POST", base+"/harnesses/"+hid+"/deployments", map[string]any{"environment": "production", "connectionId": cid2, "region": "us-east-1", "instanceType": "t3.small"})
	expect(code, out, 201, "production to the second account")
	prodID := out["deployment"].(map[string]any)["id"].(string)
	if out["deployment"].(map[string]any)["connectionName"] != "Prod AWS" {
		t.Fatalf("production deployment = %v", out)
	}
	code, out = call("viewer", "GET", base+"/connections", nil)
	if n := len(out["connections"].([]any)); n != 3 {
		t.Fatalf("connections = %d", n)
	}
	code, out = call("owner", "DELETE", base+"/deployments/"+prodID, nil)
	expect(code, out, 202, "remove the production deployment")

	// Reading: viewers see deployments, never key material.
	code, out = call("viewer", "GET", base+"/deployments/"+did, nil)
	expect(code, out, 200, "viewer reads deployment")
	raw, _ := json.Marshal(out)
	if strings.Contains(string(raw), apiKey) || strings.Contains(string(raw), sha256Hex(apiKey)) {
		t.Fatal("deployment detail exposes the key or its hash")
	}
	if len(out["keys"].([]any)) != 1 || len(out["events"].([]any)) != 1 {
		t.Fatalf("detail = %v", out)
	}
	code, out = call("viewer", "GET", base+"/harnesses/"+hid+"/deployments", nil)
	expect(code, out, 200, "list per harness")
	if len(out["deployments"].([]any)) != 2 { // staging, and production (being removed)
		t.Fatalf("list = %v", out)
	}

	// Endpoint keys.
	code, out = call("viewer", "POST", base+"/deployments/"+did+"/keys", map[string]any{"label": "CI"})
	expect(code, out, 403, "viewer creates a key")
	code, out = call("dev", "POST", base+"/deployments/"+did+"/keys", map[string]any{"label": "CI"})
	expect(code, out, 201, "create key")
	keyID := out["key"].(map[string]any)["id"].(string)
	code, out = call("dev", "DELETE", base+"/deployments/"+did+"/keys/"+keyID, nil)
	expect(code, out, 204, "revoke key")
	code, out = call("dev", "DELETE", base+"/deployments/"+did+"/keys/"+keyID, nil)
	expect(code, out, 404, "revoke twice")

	// Every change queued a job for the worker, in the same transaction.
	var queued []string
	rows, _ := p.Query(ctx, `select args->>'action' from river_job where kind = 'deployment' and args->>'deploymentId' = $1 order by id`, did)
	for rows.Next() {
		var a string
		rows.Scan(&a)
		queued = append(queued, a)
	}
	if strings.Join(queued, ",") != "deploy,sync_secret,sync_secret" {
		t.Fatalf("queued jobs = %v", queued)
	}

	// Heartbeats: placed by token, rate-limited, summed into today's usage.
	token := "ohd_" + strings.ReplaceAll(newID(), "-", "")
	if _, err := p.Exec(ctx, `insert into deployment_tokens (token_hash, org_id, deployment_id) values ($1, $2, $3)`, sha256Hex(token), orgA, did); err != nil {
		t.Fatal(err)
	}
	beat := func(tok string, body any) int {
		b, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/v1/agents/heartbeat", bytes.NewReader(b))
		req.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	hb := map[string]any{"version": "v1.2.3", "instanceId": "i-abc", "ready": true, "uptimeSeconds": 61, "requests": 10, "errors": 1,
		"tokensIn": 500, "tokensOut": 200, "latencyMs": []int64{6, 3, 1, 0, 0, 0, 0, 0, 0, 0}}
	if c := beat(token, hb); c != 204 {
		t.Fatalf("heartbeat = %d", c)
	}
	if c := beat(token, hb); c != 429 {
		t.Fatalf("second heartbeat within 20 s = %d", c)
	}
	// Pretend a minute has passed (in the org, since RLS is forced on owners too).
	if err := (pool{p}).inOrgTx(ctx, orgA, true, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `update deployments set last_heartbeat_at = now() - interval '1 minute' where id = $1`, did)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if c := beat(token, hb); c != 204 {
		t.Fatalf("heartbeat after a minute = %d", c)
	}
	for name, bad := range map[string]map[string]any{
		"short histogram": {"requests": 1, "latencyMs": []int64{1}},
		"negative":        {"requests": -1, "latencyMs": make([]int64, 10)},
		"errors > reqs":   {"requests": 1, "errors": 2, "latencyMs": make([]int64, 10)},
	} {
		if c := beat(token, bad); c != 400 {
			t.Errorf("%s: heartbeat = %d, want 400", name, c)
		}
	}
	if c := beat("ohd_unknown", hb); c != 401 {
		t.Fatalf("unknown token = %d", c)
	}
	if c := beat("not-a-token", hb); c != 401 {
		t.Fatalf("malformed token = %d", c)
	}
	code, out = call("viewer", "GET", base+"/deployments/"+did, nil)
	usage := out["usage"].([]any)
	if len(usage) != 1 {
		t.Fatalf("usage = %v", out["usage"])
	}
	u := usage[0].(map[string]any)
	if u["requests"] != 20.0 || u["errors"] != 2.0 || u["tokensIn"] != 1000.0 || u["p95Ms"] != 500.0 {
		t.Fatalf("usage day = %v", u)
	}
	if out["heartbeat"].(map[string]any)["instanceId"] != "i-abc" || out["lastHeartbeatAt"] == nil {
		t.Fatalf("heartbeat info = %v", out["heartbeat"])
	}

	// Retry: only a failed deployment.
	code, out = call("dev", "POST", base+"/deployments/"+did+"/retry", nil)
	expect(code, out, 409, "retry a pending deployment")
	if err := (pool{p}).inOrgTx(ctx, orgA, true, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `update deployments set status = 'failed', status_message = 'provision: boom' where id = $1`, did)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	code, out = call("viewer", "POST", base+"/deployments/"+did+"/retry", nil)
	expect(code, out, 403, "viewer retries")
	code, out = call("dev", "POST", base+"/deployments/"+did+"/retry", nil)
	expect(code, out, 202, "retry")
	var lastJob string
	p.QueryRow(ctx, `select args->>'action' from river_job where args->>'deploymentId' = $1 order by id desc limit 1`, did).Scan(&lastJob)
	if lastJob != "deploy" {
		t.Fatalf("retry queued %q", lastJob)
	}
	// A failed removal is retried as a removal.
	if err := (pool{p}).inOrgTx(ctx, orgA, true, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `update deployments set status = 'failed', status_message = 'destroy: AccessDenied' where id = $1`, did)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	code, out = call("dev", "POST", base+"/deployments/"+did+"/retry", nil)
	expect(code, out, 202, "retry a failed removal")
	p.QueryRow(ctx, `select args->>'action' from river_job where args->>'deploymentId' = $1 order by id desc limit 1`, did).Scan(&lastJob)
	if lastJob != "destroy" {
		t.Fatalf("retrying a failed removal queued %q", lastJob)
	}
	code, out = call("dev", "DELETE", base+"/deployments/"+did, nil)
	expect(code, out, 409, "remove while a removal is queued")
	// Back to failed so the rest of the test can exercise removal itself.
	(pool{p}).inOrgTx(ctx, orgA, true, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `update deployments set status = 'failed', status_message = 'provision: boom' where id = $1`, did)
		return err
	})

	// The worker's token endpoint: its own shared secret, connection subjects only.
	mint := func(bearer string, body any) (int, map[string]any) {
		b, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/internal/oidc-token", bytes.NewReader(b))
		req.Header.Set("Authorization", "Bearer "+bearer)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		var out map[string]any
		json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	subject := "org:" + orgA + ":connection:" + cid
	if c, _ := mint("wrong", map[string]any{"subject": subject}); c != 404 {
		t.Fatalf("mint with a wrong token = %d", c)
	}
	if c, _ := mint("worker-secret", map[string]any{"subject": "admin"}); c != 400 {
		t.Fatalf("mint for a non-connection subject = %d", c)
	}
	c, mout := mint("worker-secret", map[string]any{"subject": subject})
	if c != 200 {
		t.Fatalf("mint = %d %v", c, mout)
	}
	if claims, err := verifyToken(mout["token"].(string), issuer.jwk()); err != nil || claims["sub"] != subject || claims["aud"] != "sts.amazonaws.com" {
		t.Fatalf("minted token: %v %v", claims, err)
	}

	// Other orgs see nothing.
	code, out = call("bowner", "GET", base+"/deployments/"+did, nil)
	expect(code, out, 404, "outsider reads deployment")
	code, out = call("bowner", "GET", "/v1/orgs/"+orgB+"/deployments/"+did, nil)
	expect(code, out, 404, "deployment through another org")
	code, out = call("bowner", "GET", "/v1/orgs/"+orgB+"/connections", nil)
	expect(code, out, 200, "B lists connections")
	if len(out["connections"].([]any)) != 0 {
		t.Fatal("B sees A's connections")
	}

	// The connection can't be removed while a deployment uses it.
	code, out = call("owner", "DELETE", base+"/connections/"+cid, nil)
	expect(code, out, 409, "delete connection in use")

	// Destroy.
	code, out = call("viewer", "DELETE", base+"/deployments/"+did, nil)
	expect(code, out, 403, "viewer destroys")
	code, out = call("dev", "DELETE", base+"/deployments/"+did, nil)
	expect(code, out, 202, "destroy")
	code, out = call("dev", "DELETE", base+"/deployments/"+did, nil)
	expect(code, out, 409, "destroy twice")
	code, out = call("dev", "POST", base+"/deployments/"+did+"/keys", map[string]any{"label": "late"})
	expect(code, out, 409, "key for a deployment being removed")

	// The tenant role can't read deployment tokens.
	tx, _ := p.Begin(ctx)
	tx.Exec(ctx, `select set_config('app.org_id', $1, true)`, orgA)
	tx.Exec(ctx, `set local role openharness_tenant`)
	if _, err := tx.Exec(ctx, `select * from deployment_tokens`); err == nil {
		t.Error("tenant role read deployment_tokens")
	}
	tx.Rollback(ctx)

	code, out = call("owner", "GET", base+"/audit-events?limit=100", nil)
	seen := map[string]bool{}
	for _, e := range out["events"].([]any) {
		seen[e.(map[string]any)["action"].(string)] = true
	}
	for _, a := range []string{"connection.create", "connection.verify", "deployment.create", "endpoint_key.create", "endpoint_key.revoke", "deployment.destroy"} {
		if !seen[a] {
			t.Errorf("audit log missing %s", a)
		}
	}
}

// newTestPool connects the way the API does in production: unnamed
// statements only (QueryExecModeExec), which changes how some Go values are
// encoded, so tests catch what Neon's pooler would see.
func newTestPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	return pgxpool.NewWithConfig(ctx, cfg)
}
