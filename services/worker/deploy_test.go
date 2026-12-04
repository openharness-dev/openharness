package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestCloudflareDNS(t *testing.T) {
	var mu sync.Mutex
	records := map[string]cfRecord{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer cf-token" || !strings.HasPrefix(r.URL.Path, "/zones/zone1/dns_records") {
			w.WriteHeader(403)
			io.WriteString(w, `{"success":false,"errors":[{"message":"Authentication error"}]}`)
			return
		}
		id := strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/zones/zone1/dns_records"), "/")
		var rec cfRecord
		json.NewDecoder(r.Body).Decode(&rec)
		var result any = map[string]any{}
		switch r.Method {
		case "GET":
			list := []cfRecord{}
			for _, x := range records {
				if x.Name == r.URL.Query().Get("name") {
					list = append(list, x)
				}
			}
			result = list
		case "POST":
			rec.ID = "rec" + rec.Name
			records[rec.ID] = rec
		case "PUT":
			rec.ID = id
			records[id] = rec
		case "DELETE":
			delete(records, id)
		}
		json.NewEncoder(w).Encode(map[string]any{"success": true, "result": result})
	}))
	defer srv.Close()
	c := newCloudflareDNS("cf-token", "zone1")
	c.base = srv.URL
	ctx := context.Background()
	if err := c.Upsert(ctx, "a.run.example.test", "203.0.113.1"); err != nil {
		t.Fatal(err)
	}
	if err := c.Upsert(ctx, "a.run.example.test", "203.0.113.2"); err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records["reca.run.example.test"].Content != "203.0.113.2" || records["reca.run.example.test"].Proxied {
		t.Fatalf("records = %v", records)
	}
	if err := c.Delete(ctx, "a.run.example.test"); err != nil || len(records) != 0 {
		t.Fatalf("delete: %v %v", err, records)
	}
	bad := newCloudflareDNS("wrong", "zone1")
	bad.base = srv.URL
	if err := bad.Upsert(ctx, "x", "1.1.1.1"); err == nil || !strings.Contains(err.Error(), "Authentication error") {
		t.Fatalf("bad token: %v", err)
	}
}

// Fakes for the state-machine test.
type fakeProv struct {
	mu        sync.Mutex
	plans     []Plan
	creds     []CloudCreds
	destroyed []string
	upErr     error
}

func (f *fakeProv) Up(_ context.Context, p Plan, c CloudCreds, _ io.Writer) (Outputs, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.plans, f.creds = append(f.plans, p), append(f.creds, c)
	if f.upErr != nil {
		return Outputs{}, f.upErr
	}
	return Outputs{InstanceID: "i-0abc", PublicIP: "203.0.113.7", PlatformSecretARN: "arn:p", CustomerSecretARN: "arn:c",
		CustomerSecretName: "openharness/x/" + p.Slug + "/env"}, nil
}

func (f *fakeProv) Destroy(_ context.Context, id, _ string, c CloudCreds, _ io.Writer) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.destroyed = append(f.destroyed, id)
	return nil
}

type fakeDNS struct{ records map[string]string }

func (f *fakeDNS) Upsert(_ context.Context, n, ip string) error { f.records[n] = ip; return nil }
func (f *fakeDNS) Delete(_ context.Context, n string) error     { delete(f.records, n); return nil }

type fakeBuilder struct{ specs []json.RawMessage }

func (f *fakeBuilder) Build(_ context.Context, spec json.RawMessage, arch string) (string, string, error) {
	f.specs = append(f.specs, spec)
	return "/dl/abc.1.mac/agent-linux-" + arch, strings.Repeat("ef", 32), nil
}

type fakeMinter struct{ subjects []string }

func (f *fakeMinter) Mint(_ context.Context, sub string) (string, error) {
	f.subjects = append(f.subjects, sub)
	return "web-identity-token", nil
}

// TestDeployStateMachine runs deploy, key sync, a failed deploy, retry and
// destroy against a migrated database with fake AWS, DNS and builder.
func TestDeployStateMachine(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	cfg, _ := pgxpool.ParseConfig(dsn)
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	st := store{pool}

	// Seed: an org with a harness, v1, a verified connection, a deployment and a key.
	org, user, harness, version, conn, dep := newID(), newID(), newID(), newID(), newID(), newID()
	if _, err := pool.Exec(ctx, `insert into users (id, name, email, email_verified) values ($1, 'W', $2, true)`, user, "w-"+user+"@example.test"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into organizations (id, name, slug) values ($1, 'W', $1)`, org); err != nil {
		t.Fatal(err)
	}
	spec := `{"name":"support-bot","model":{"apiKeyEnv":"DEEPSEEK_API_KEY"},"server":{"modelId":"support-bot"}}`
	keyHash := strings.ReplaceAll(newID()+newID(), "-", "")[:64] // unique per run
	err = st.inOrg(ctx, org, func(tx pgx.Tx) error {
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`insert into harnesses (id, org_id, name, draft_spec) values ($1, $2, 'Support Bot', '{}')`, []any{harness, org}},
			{`insert into harness_versions (id, org_id, harness_id, number, spec, spec_sha256) values ($1, $2, $3, 1, $4::jsonb, 'x')`, []any{version, org, harness, spec}},
			{`insert into cloud_connections (id, org_id, name, account_id, default_region, role_arn, status) values ($1, $2, 'AWS', '123456789012', 'eu-west-1', 'arn:aws:iam::123456789012:role/OpenHarnessDeployer-x', 'verified')`, []any{conn, org}},
			{`insert into deployments (id, org_id, harness_id, environment, version_id, version_number, connection_id, region, instance_type, slug, endpoint_url)
			  values ($1, $2, $3, 'staging', $4, 1, $5, 'eu-west-1', 't4g.small', 'support-bot-staging-test1', 'https://support-bot-staging-test1.run.example.test/v1')`, []any{dep, org, harness, version, conn}},
			{`insert into endpoint_keys (id, org_id, deployment_id, label, prefix, key_hash) values ($1, $2, $3, 'Default', 'ohk_x', $4)`, []any{newID(), org, dep, keyHash}},
		} {
			if _, err := tx.Exec(ctx, q.sql, q.args...); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	prov, dns, builder, minter := &fakeProv{}, &fakeDNS{records: map[string]string{}}, &fakeBuilder{}, &fakeMinter{}
	healthy := true
	d := &deployer{store: st, prov: prov, dns: dns, builder: builder, minter: minter,
		health: func(context.Context, string) error {
			if healthy {
				return nil
			}
			return errors.New("connection refused")
		},
		siteURL: "https://app.example.test", runDomain: "run.example.test",
		log: slog.New(slog.NewTextHandler(io.Discard, nil)), healthFor: time.Second}

	state := func() (status, msg string, endpoint *string, outputs map[string]any, events []string) {
		t.Helper()
		st.inOrg(ctx, org, func(tx pgx.Tx) error {
			var outs []byte
			if err := tx.QueryRow(ctx, `select status, status_message, endpoint_url, outputs from deployments where id = $1`, dep).Scan(&status, &msg, &endpoint, &outs); err != nil {
				t.Fatal(err)
			}
			json.Unmarshal(outs, &outputs)
			rows, _ := tx.Query(ctx, `select kind from deployment_events where deployment_id = $1 order by at, id`, dep)
			events, _ = pgx.CollectRows(rows, pgx.RowTo[string])
			return nil
		})
		return
	}
	tokens := func() int {
		var n int
		pool.QueryRow(ctx, `select count(*) from deployment_tokens where deployment_id = $1`, dep).Scan(&n)
		return n
	}

	// Deploy.
	if err := d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "deploy"}); err != nil {
		t.Fatal(err)
	}
	status, msg, endpoint, outs, events := state()
	if status != "active" || *endpoint != "https://support-bot-staging-test1.run.example.test/v1" || outs["instanceId"] != "i-0abc" ||
		!strings.Contains(msg, "DEEPSEEK_API_KEY") || strings.Join(events, ",") != "provisioning,provisioned,active" {
		t.Fatalf("after deploy: %s %q %v %v %v", status, msg, *endpoint, outs, events)
	}
	if dns.records["support-bot-staging-test1.run.example.test"] != "203.0.113.7" {
		t.Fatalf("dns = %v", dns.records)
	}
	p := prov.plans[0]
	if p.Arch != "arm64" || p.BinaryURL != "https://app.example.test/dl/abc.1.mac/agent-linux-arm64" ||
		p.PlatformSecret["OPENHARNESS_ENDPOINT_KEYS"] != "sha256:"+keyHash || !strings.HasPrefix(p.PlatformSecret["OPENHARNESS_DEPLOYMENT_TOKEN"], "ohd_") ||
		p.PlatformSecret["OPENHARNESS_HEARTBEAT_URL"] != "https://app.example.test/api/agents/heartbeat" || strings.Join(p.CustomerEnv, ",") != "DEEPSEEK_API_KEY" {
		t.Fatalf("plan = %+v", p)
	}
	if prov.creds[0].RoleArn != "arn:aws:iam::123456789012:role/OpenHarnessDeployer-x" || minter.subjects[0] != "org:"+org+":connection:"+conn {
		t.Fatalf("creds = %+v, subjects = %v", prov.creds[0], minter.subjects)
	}
	var built map[string]any
	json.Unmarshal(builder.specs[0], &built)
	if s := built["server"].(map[string]any); s["authMode"] != "bearer" || s["host"] != "127.0.0.1" {
		t.Fatalf("built spec server = %v", s)
	}
	if tokens() != 1 {
		t.Fatalf("tokens = %d", tokens())
	}

	// A key sync re-runs provisioning without leaving active; tokens keep
	// the previous one valid too.
	if err := d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "sync_secret"}); err != nil {
		t.Fatal(err)
	}
	if prov.plans[0].KeepInstance || !prov.plans[1].KeepInstance {
		t.Fatal("a key sync must keep the instance; a deploy may replace it")
	}
	if status, _, _, _, events = state(); status != "active" || events[len(events)-1] != "keys_synced" || tokens() != 2 {
		t.Fatalf("after sync: %s %v tokens=%d", status, events, tokens())
	}
	d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "sync_secret"})
	if tokens() != 2 {
		t.Fatalf("old tokens not pruned: %d", tokens())
	}

	// A failure is recorded with its step; a key sync failure leaves it active.
	prov.upErr = errors.New("error: creating EC2 Instance: UnauthorizedOperation")
	if err := d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "sync_secret"}); err != nil {
		t.Fatal(err)
	}
	if status, msg, _, _, _ = state(); status != "active" || !strings.HasPrefix(msg, "provision:") {
		t.Fatalf("failed sync: %s %q", status, msg)
	}
	if err := d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "deploy"}); err != nil {
		t.Fatal(err)
	}
	if status, msg, _, _, events = state(); status != "failed" || !strings.Contains(msg, "UnauthorizedOperation") || events[len(events)-1] != "failed" {
		t.Fatalf("failed deploy: %s %q %v", status, msg, events)
	}
	prov.upErr, healthy = nil, false
	d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "deploy"})
	if status, msg, _, _, _ = state(); status != "failed" || !strings.HasPrefix(msg, "health:") {
		t.Fatalf("unhealthy deploy: %s %q", status, msg)
	}
	healthy = true
	d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "deploy"})
	if status, _, _, _, _ = state(); status != "active" {
		t.Fatalf("retry: %s", status)
	}

	// Destroy removes the stack, the DNS record and the tokens.
	if err := d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "destroy"}); err != nil {
		t.Fatal(err)
	}
	if status, _, _, _, events = state(); status != "destroyed" || events[len(events)-1] != "destroyed" || len(prov.destroyed) != 1 ||
		len(dns.records) != 0 || tokens() != 0 {
		t.Fatalf("after destroy: %s %v destroyed=%v dns=%v tokens=%d", status, events, prov.destroyed, dns.records, tokens())
	}
	// Late jobs for a destroyed deployment do nothing.
	before := len(prov.plans)
	d.run(ctx, DeploymentJob{OrgID: org, DeploymentID: dep, Action: "deploy"})
	if len(prov.plans) != before {
		t.Fatal("deployed a destroyed deployment")
	}

	// Without DNS configured the hostname comes from the instance's IP.
	d.dns = nil
	if d.hostname("x") != "" {
		t.Fatal("hostname without DNS")
	}
}
