package runtime

// Tests for what deployed agents need: SigV4 signing, Secrets Manager via
// instance-role credentials, secret overlays, hashed endpoint keys,
// readiness and heartbeats. AWS is faked with local HTTP servers.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"openharness/spec"
)

// The example request from AWS's Signature Version 4 documentation
// (IAM ListUsers, 2015-08-30), with its published signature.
func TestSignV4KnownVector(t *testing.T) {
	req, _ := http.NewRequest("GET", "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08", nil)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=utf-8")
	now, _ := time.Parse("20060102T150405Z", "20150830T123600Z")
	signV4(req, nil, awsCreds{AccessKeyID: "AKIDEXAMPLE", SecretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"}, "us-east-1", "iam", now)
	want := "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7"
	if got := req.Header.Get("Authorization"); got != want {
		t.Fatalf("Authorization =\n%s\nwant\n%s", got, want)
	}
}

// fakeAWS serves IMDSv2 and Secrets Manager. It checks the IMDS token, that
// GetSecretValue is signed with the instance role's key, and returns value.
type fakeAWS struct {
	mu    sync.Mutex
	value string
	fail  bool
	calls atomic.Int32
}

func (f *fakeAWS) start(t *testing.T) {
	t.Helper()
	imds := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "PUT" && r.URL.Path == "/latest/api/token":
			if r.Header.Get("X-aws-ec2-metadata-token-ttl-seconds") == "" {
				w.WriteHeader(400)
				return
			}
			io.WriteString(w, "imds-token")
		case r.Header.Get("X-aws-ec2-metadata-token") != "imds-token":
			w.WriteHeader(401)
		case r.URL.Path == "/latest/meta-data/iam/security-credentials/":
			io.WriteString(w, "oh-deploy-role")
		case r.URL.Path == "/latest/meta-data/iam/security-credentials/oh-deploy-role":
			json.NewEncoder(w).Encode(map[string]any{"AccessKeyId": "ASIAFAKE", "SecretAccessKey": "secret", "Token": "session-token", "Expiration": time.Now().Add(time.Hour)})
		case r.URL.Path == "/latest/meta-data/instance-id":
			io.WriteString(w, "i-0123456789abcdef0")
		default:
			w.WriteHeader(404)
		}
	}))
	sm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.calls.Add(1)
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=ASIAFAKE/") || !strings.Contains(auth, "/eu-west-1/secretsmanager/aws4_request") ||
			r.Header.Get("X-Amz-Security-Token") != "session-token" || r.Header.Get("X-Amz-Target") != "secretsmanager.GetSecretValue" {
			w.WriteHeader(403)
			io.WriteString(w, `{"__type":"AccessDeniedException","message":"bad signature"}`)
			return
		}
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		f.mu.Lock()
		defer f.mu.Unlock()
		if f.fail || !strings.HasSuffix(body["SecretId"], ":secret:oh/dep-1") {
			w.WriteHeader(400)
			io.WriteString(w, `{"__type":"ResourceNotFoundException","message":"no such secret"}`)
			return
		}
		json.NewEncoder(w).Encode(map[string]string{"ARN": body["SecretId"], "SecretString": f.value})
	}))
	t.Cleanup(imds.Close)
	t.Cleanup(sm.Close)
	oldIMDS, oldSM := imdsBase, smEndpoint
	imdsBase = imds.URL
	smEndpoint = func(string) string { return sm.URL }
	t.Cleanup(func() { imdsBase, smEndpoint = oldIMDS, oldSM })
	t.Setenv("AWS_ACCESS_KEY_ID", "")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "")
}

func (f *fakeAWS) set(value string, fail bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.value, f.fail = value, fail
}

func withLookupEnv(t *testing.T) {
	old := LookupEnv
	t.Cleanup(func() { LookupEnv = old })
}

func TestSecretsFromSecretsManager(t *testing.T) {
	aws := &fakeAWS{}
	aws.start(t)
	withLookupEnv(t)
	aws.set(`{"MODEL_KEY":"sk-one","OTHER":"x"}`, false)

	src, err := NewSecretSource("aws-sm:arn:aws:secretsmanager:eu-west-1:123456789012:secret:oh/dep-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := src.Load(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MODEL_KEY", "from-env")
	t.Setenv("ONLY_ENV", "env-value")
	src.Install()
	if LookupEnv("MODEL_KEY") != "sk-one" || LookupEnv("ONLY_ENV") != "env-value" {
		t.Fatalf("overlay: MODEL_KEY=%q ONLY_ENV=%q", LookupEnv("MODEL_KEY"), LookupEnv("ONLY_ENV"))
	}

	// Rotation applies on the next load; a failed load keeps the last values.
	aws.set(`{"MODEL_KEY":"sk-two"}`, false)
	if err := src.Load(t.Context()); err != nil || LookupEnv("MODEL_KEY") != "sk-two" {
		t.Fatalf("rotation: err=%v key=%q", err, LookupEnv("MODEL_KEY"))
	}
	aws.set("", true)
	if err := src.Load(t.Context()); err == nil || !strings.Contains(err.Error(), "ResourceNotFoundException") {
		t.Fatalf("want a not-found error, got %v", err)
	}
	if LookupEnv("MODEL_KEY") != "sk-two" {
		t.Fatal("failed refresh dropped the last good values")
	}
	if loaded, err := src.Status(); loaded.IsZero() || err == nil {
		t.Fatalf("status = %v, %v", loaded, err)
	}

	// Not JSON: refused, previous values kept.
	aws.set("not json", false)
	if err := src.Load(t.Context()); err == nil {
		t.Fatal("non-JSON secret accepted")
	}
}

func TestSecretSourceParsing(t *testing.T) {
	if s, err := NewSecretSource(""); s != nil || err != nil {
		t.Fatal("empty reference should mean no source")
	}
	for _, bad := range []string{"aws-sm:", "vault:x", "nocolon"} {
		if _, err := NewSecretSource(bad); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	withLookupEnv(t)
	p := filepath.Join(t.TempDir(), "s.json")
	os.WriteFile(p, []byte(`{"A":"1"}`), 0o600)
	s, err := NewSecretSource("file:" + p)
	if err != nil || s.Load(t.Context()) != nil {
		t.Fatal(err)
	}
	s.Install()
	if LookupEnv("A") != "1" {
		t.Fatal("file source not applied")
	}
}

func TestMultipleSecretSources(t *testing.T) {
	withLookupEnv(t)
	dir := t.TempDir()
	a, b := filepath.Join(dir, "platform.json"), filepath.Join(dir, "customer.json")
	os.WriteFile(a, []byte(`{"EP_KEYS":"sha256:aa","MODEL_KEY":"from-platform"}`), 0o600)
	os.WriteFile(b, []byte(`{"MODEL_KEY":"sk-customer","OTHER":""}`), 0o600)
	s, err := NewSecretSource("file:" + a + ", file:" + b)
	if err != nil || s.Load(t.Context()) != nil {
		t.Fatal(err)
	}
	t.Setenv("OTHER", "env-other")
	s.Install()
	if LookupEnv("EP_KEYS") != "sha256:aa" || LookupEnv("MODEL_KEY") != "sk-customer" || LookupEnv("OTHER") != "env-other" {
		t.Fatalf("merged: EP_KEYS=%q MODEL_KEY=%q OTHER=%q", LookupEnv("EP_KEYS"), LookupEnv("MODEL_KEY"), LookupEnv("OTHER"))
	}
	if _, err := NewSecretSource("file:" + a + ",vault:x"); err == nil {
		t.Fatal("bad second source accepted")
	}
	os.Remove(b)
	if err := s.Load(t.Context()); err == nil {
		t.Fatal("missing second source not reported")
	}
}

func deployServer(t *testing.T, mutate func(*spec.Spec)) (*Server, *httptest.Server) {
	t.Helper()
	mock := &mockOpenAI{}
	llm := httptest.NewServer(mock.handler(t))
	t.Cleanup(llm.Close)
	s := spec.Default()
	s.Model.BaseURL = llm.URL
	s.Model.APIKeyEnv = ""
	s.Permissions.WorkspaceRoot = t.TempDir()
	s.Sessions.Dir = t.TempDir()
	s.Memory.Path = t.TempDir() + "/mem.json"
	s.Observability.LogLevel = "error"
	if mutate != nil {
		mutate(s)
	}
	srv, err := NewServer(t.Context(), s)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(srv.Close)
	h := httptest.NewServer(srv.Handler())
	t.Cleanup(h.Close)
	return srv, h
}

func TestHashedEndpointKeysAndReadiness(t *testing.T) {
	withLookupEnv(t)
	sum := sha256.Sum256([]byte("ohk_live_secret"))
	env := map[string]string{"EP_KEYS": "sha256:" + strings.ToUpper(hex.EncodeToString(sum[:])) + ", plain-key"}
	LookupEnv = func(k string) string { return env[k] }
	srv, h := deployServer(t, func(s *spec.Spec) {
		s.Server.AuthMode, s.Server.APIKeyEnv = "bearer", "EP_KEYS"
		s.Model.APIKeyEnv = "MODEL_KEY"
	})
	for key, want := range map[string]int{"ohk_live_secret": 200, "plain-key": 200, "ohk_live_wrong": 401, "": 401, sum2hex("ohk_live_secret"): 401} {
		req, _ := http.NewRequest("GET", h.URL+"/v1/models", nil)
		req.Header.Set("Authorization", "Bearer "+key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != want {
			t.Errorf("key %q: %d, want %d", key, res.StatusCode, want)
		}
	}

	ready := func() (int, map[string]any) {
		res, err := http.Get(h.URL + "/readyz")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var v map[string]any
		json.NewDecoder(res.Body).Decode(&v)
		return res.StatusCode, v
	}
	// The model key is missing: not ready, and it says which.
	if code, v := ready(); code != 503 || !strings.Contains(v["checks"].(map[string]any)["model_key"].(string), "MODEL_KEY") {
		t.Fatalf("readyz without model key = %d %v", code, v)
	}
	env["MODEL_KEY"] = "sk-x"
	if code, v := ready(); code != 200 || v["status"] != "ready" {
		t.Fatalf("readyz = %d %v", code, v)
	}
	// Secrets configured but never loaded: not ready.
	srv.Secrets = &SecretSource{}
	if code, _ := ready(); code != 503 {
		t.Fatal("ready before secrets loaded")
	}
	srv.Secrets.loaded = time.Now()
	srv.Drain()
	if code, v := ready(); code != 503 || v["checks"].(map[string]any)["draining"] == nil {
		t.Fatalf("draining server reported ready: %d %v", code, v)
	}
	// Liveness doesn't depend on readiness.
	if res, _ := http.Get(h.URL + "/healthz"); res.StatusCode != 200 {
		t.Fatal("healthz failed while draining")
	}
}

func sum2hex(s string) string {
	b := sha256.Sum256([]byte(s))
	return "sha256:" + hex.EncodeToString(b[:])
}

func TestHeartbeats(t *testing.T) {
	withLookupEnv(t)
	aws := &fakeAWS{}
	aws.start(t) // for the instance id

	var mu sync.Mutex
	var got []Heartbeat
	status := 200
	cp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer dep-token" {
			w.WriteHeader(401)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		for _, banned := range []string{"hello", "messages", "content"} {
			if strings.Contains(string(raw), banned) {
				t.Errorf("heartbeat carries conversation data (%q): %s", banned, raw)
			}
		}
		var hb Heartbeat
		json.Unmarshal(raw, &hb)
		mu.Lock()
		defer mu.Unlock()
		got = append(got, hb)
		w.WriteHeader(status)
	}))
	t.Cleanup(cp.Close)
	env := map[string]string{"OPENHARNESS_HEARTBEAT_URL": cp.URL, "OPENHARNESS_DEPLOYMENT_TOKEN": "dep-token"}
	LookupEnv = func(k string) string { return env[k] }

	srv, h := deployServer(t, nil)
	for i := 0; i < 3; i++ {
		res := post(t, h.URL, `{"messages":[{"role":"user","content":"hello"}]}`, nil)
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
	}
	hb := &Heartbeater{Version: "v-test", Agent: "a", Metrics: srv.Metrics, Ready: func() bool { return true }}
	if !hb.Enabled() {
		t.Fatal("heartbeats should be enabled")
	}
	hb.instance = instanceID(t.Context())

	// A server error keeps the counters for the next beat.
	status = 503
	if err := hb.Beat(t.Context()); err == nil {
		t.Fatal("want an error on 503")
	}
	status = 200
	if err := hb.Beat(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := hb.Beat(t.Context()); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 3 {
		t.Fatalf("got %d heartbeats", len(got))
	}
	first, second, third := got[0], got[1], got[2]
	if first.Requests != 3 || second.Requests != 3 || second.TokensIn != 30 || second.TokensOut != 15 {
		t.Fatalf("counters after a failed beat: %+v / %+v", first.Counters, second.Counters)
	}
	if third.Requests != 0 || third.TokensIn != 0 {
		t.Fatalf("counters not reset after a successful beat: %+v", third.Counters)
	}
	var buckets int64
	for _, n := range second.LatencyMs {
		buckets += n
	}
	if buckets != 3 || len(second.LatencyBoundsMs) != len(second.LatencyMs)-1 {
		t.Fatalf("latency histogram = %v (bounds %v)", second.LatencyMs, second.LatencyBoundsMs)
	}
	if second.InstanceID != "i-0123456789abcdef0" || second.Version != "v-test" || !second.Ready {
		t.Fatalf("heartbeat = %+v", second)
	}

	// A rejected token drops the counters rather than piling them up.
	env["OPENHARNESS_DEPLOYMENT_TOKEN"] = "rotated-away"
	srv.Metrics.Observe(time.Second, false, Usage{PromptTokens: 1})
	if err := hb.Beat(t.Context()); err == nil {
		t.Fatal("want 401")
	}
	if c := srv.Metrics.take(); c.Requests != 0 {
		t.Fatalf("counters kept after 401: %+v", c)
	}
}

func TestLatencyBuckets(t *testing.T) {
	m := NewMetrics()
	for _, d := range []time.Duration{50 * time.Millisecond, 100 * time.Millisecond, 101 * time.Millisecond, 2 * time.Minute} {
		m.Observe(d, d > time.Minute, Usage{})
	}
	c := m.take()
	if c.LatencyMs[0] != 2 || c.LatencyMs[1] != 1 || c.LatencyMs[len(latencyBounds)] != 1 || c.Errors != 1 {
		t.Fatalf("buckets = %v errors = %d", c.LatencyMs, c.Errors)
	}
}
