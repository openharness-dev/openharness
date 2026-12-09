package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"regexp"
	"time"
)

// Pinger is the slice of *pgxpool.Pool the server needs; tests swap in a fake.
type Pinger interface {
	Ping(ctx context.Context) error
}

// MigrationCounter reports how many migrations have been applied.
type MigrationCounter interface {
	AppliedMigrations(ctx context.Context) (int, error)
}

// Server is the OpenHarness control-plane API: health, status, and the
// authenticated /v1 resources.
type Server struct {
	db          Pinger           // nil when DATABASE_URL is not set
	migs        MigrationCounter // nil when DATABASE_URL is not set
	store       Store            // nil when DATABASE_URL is not set
	harnesses   HarnessStore     // nil when DATABASE_URL is not set
	builds      BuildService     // nil when BUILDER_INTERNAL_TOKEN is not set
	deploys     DeployStore      // nil when DATABASE_URL is not set
	jobs        Jobs             // nil until River is set up
	oidc        *OIDCIssuer      // nil when AUTH_ISSUER is not set
	cloud       CloudVerifier
	runDomain   string       // deployments get <slug>.<runDomain>
	workerToken string       // shared with the deploy worker (WORKER_INTERNAL_TOKEN)
	waker       *workerWaker // pokes the deploy worker after a job is queued; nil is fine
	// downloadLimit is how many harnesses an org can download binaries
	// for (MAX_DOWNLOADABLE_HARNESSES; 0 = unlimited). One number for now;
	// per-plan entitlements replace it with billing.
	downloadLimit int
	verifier      *Verifier // nil when AUTH_ISSUER is not set
	log           *slog.Logger
	started       time.Time
	version       string
	commit        string
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.healthz)
	mux.HandleFunc("GET /readyz", s.readyz)
	mux.HandleFunc("GET /v1/status", s.status)
	mux.HandleFunc("GET /v1/me", s.requireAuth(s.me))
	mux.HandleFunc("GET /v1/orgs/{orgId}/audit-events", s.requireAuth(s.auditEvents))
	mux.HandleFunc("GET /v1/catalog", s.requireAuth(s.catalog))
	mux.HandleFunc("POST /v1/validate", s.requireAuth(s.validateSpec))
	h := func(f http.HandlerFunc) http.HandlerFunc { return s.requireAuth(s.requireHarnesses(f)) }
	mux.HandleFunc("GET /v1/orgs/{orgId}/harnesses", h(s.listHarnesses))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses", h(s.createHarness))
	mux.HandleFunc("GET /v1/orgs/{orgId}/harnesses/{id}", h(s.getHarness))
	mux.HandleFunc("PATCH /v1/orgs/{orgId}/harnesses/{id}", h(s.updateHarness))
	mux.HandleFunc("DELETE /v1/orgs/{orgId}/harnesses/{id}", h(s.deleteHarness))
	mux.HandleFunc("PUT /v1/orgs/{orgId}/harnesses/{id}/draft", h(s.saveDraft))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/versions", h(s.createVersion))
	mux.HandleFunc("GET /v1/orgs/{orgId}/harnesses/{id}/versions/{n}", h(s.getVersion))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/versions/{n}/restore", h(s.restoreVersion))
	mux.HandleFunc("PUT /v1/orgs/{orgId}/harnesses/{id}/environments/{env}", h(s.setEnvironment))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/versions/{n}/builds", h(s.buildVersion))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/draft/builds", h(s.buildDraft))
	mux.HandleFunc("GET /v1/orgs/{orgId}/harnesses/{id}/builds", h(s.listBuilds))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/builds/{buildId}/link", h(s.buildLink))
	d := func(f http.HandlerFunc) http.HandlerFunc { return s.requireAuth(s.requireDeploys(f)) }
	mux.HandleFunc("GET /v1/orgs/{orgId}/connections", d(s.listConnections))
	mux.HandleFunc("POST /v1/orgs/{orgId}/connections", d(s.createConnection))
	mux.HandleFunc("GET /v1/orgs/{orgId}/connections/{connectionId}/template", d(s.connectionTemplate))
	mux.HandleFunc("POST /v1/orgs/{orgId}/connections/{connectionId}/verify", d(s.verifyConnection))
	mux.HandleFunc("PATCH /v1/orgs/{orgId}/connections/{connectionId}", d(s.updateConnection))
	mux.HandleFunc("DELETE /v1/orgs/{orgId}/connections/{connectionId}", d(s.deleteConnection))
	mux.HandleFunc("GET /v1/orgs/{orgId}/deployments", d(s.listDeployments))
	mux.HandleFunc("GET /v1/orgs/{orgId}/harnesses/{id}/deployments", d(s.listDeployments))
	mux.HandleFunc("POST /v1/orgs/{orgId}/harnesses/{id}/deployments", d(s.createDeployment))
	mux.HandleFunc("GET /v1/orgs/{orgId}/deployments/{deploymentId}", d(s.getDeployment))
	mux.HandleFunc("DELETE /v1/orgs/{orgId}/deployments/{deploymentId}", d(s.destroyDeployment))
	mux.HandleFunc("POST /v1/orgs/{orgId}/deployments/{deploymentId}/retry", d(s.retryDeployment))
	mux.HandleFunc("POST /v1/orgs/{orgId}/deployments/{deploymentId}/keys", d(s.createEndpointKey))
	mux.HandleFunc("DELETE /v1/orgs/{orgId}/deployments/{deploymentId}/keys/{keyId}", d(s.revokeEndpointKey))
	// Public: deployed agents' heartbeats (deployment token) and the OIDC
	// documents cloud providers fetch.
	mux.HandleFunc("POST /v1/agents/heartbeat", s.heartbeat)
	mux.HandleFunc("POST /internal/oidc-token", s.mintForWorker)
	if s.oidc != nil {
		mux.HandleFunc("GET /oidc/.well-known/openid-configuration", s.oidc.handleDiscovery)
		mux.HandleFunc("GET /oidc/jwks", s.oidc.handleJWKS)
	}
	// GET-only so a wrong method on a real route still answers 405, not 404.
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "no such route")
	})
	return s.recoverer(s.requestID(s.logRequests(securityHeaders(limitBody(mux)))))
}

// requireHarnesses answers 503 when there is no database configured.
func (s *Server) requireHarnesses(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.harnesses == nil {
			writeError(w, http.StatusServiceUnavailable, "unavailable", "the database is not configured")
			return
		}
		next(w, r)
	}
}

func writeError(w http.ResponseWriter, code int, errCode, message string) {
	writeJSON(w, code, map[string]any{"error": map[string]any{"code": errCode, "message": message}})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// healthz is liveness: the process is up. It never touches the database, so a
// database outage does not get the container restarted in a loop.
func (s *Server) healthz(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// readyz is readiness: the service can do useful work, i.e. reach Postgres.
func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	db := s.checkDB(r.Context())
	code := http.StatusOK
	if db["status"] != "ok" {
		code = http.StatusServiceUnavailable
	}
	writeJSON(w, code, map[string]any{"status": map[bool]string{true: "ready", false: "not_ready"}[code == http.StatusOK], "db": db["status"]})
}

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"service":       "openharness-api",
		"version":       s.version,
		"commit":        s.commit,
		"uptimeSeconds": int(time.Since(s.started).Seconds()),
		"db":            s.checkDB(r.Context()),
	})
}

// checkDB reports database health without leaking driver errors to clients;
// the detail goes to the log instead.
func (s *Server) checkDB(ctx context.Context) map[string]any {
	if s.db == nil {
		return map[string]any{"status": "not_configured"}
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	start := time.Now()
	if err := s.db.Ping(ctx); err != nil {
		s.log.Warn("database ping failed", "err", err.Error())
		return map[string]any{"status": "down"}
	}
	out := map[string]any{"status": "ok", "latencyMs": time.Since(start).Milliseconds()}
	if s.migs != nil {
		if n, err := s.migs.AppliedMigrations(ctx); err == nil {
			out["migrations"] = n
		} else {
			s.log.Warn("migration count failed", "err", err.Error())
		}
	}
	return out
}

// ---------------------------------------------------------------- middleware

type ctxKey struct{}

var requestIDRe = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)

// requestID accepts a well-formed X-Request-Id from the web app (so one id
// follows a request across services) and mints one otherwise.
func (s *Server) requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-Id")
		if !requestIDRe.MatchString(id) {
			b := make([]byte, 12)
			_, _ = rand.Read(b)
			id = hex.EncodeToString(b)
		}
		w.Header().Set("X-Request-Id", id)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, id)))
	})
}

type statusRecorder struct {
	http.ResponseWriter
	code int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.code = code
	r.ResponseWriter.WriteHeader(code)
}

func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		next.ServeHTTP(rec, r)
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			return // health probes would drown the log
		}
		id, _ := r.Context().Value(ctxKey{}).(string)
		s.log.Info("request", "method", r.Method, "path", r.URL.Path, "status", rec.code,
			"ms", time.Since(start).Milliseconds(), "request_id", id)
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				s.log.Error("panic", "value", v, "path", r.URL.Path)
				writeJSON(w, http.StatusInternalServerError, map[string]any{"error": map[string]any{"code": "internal", "message": "internal error"}})
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		next.ServeHTTP(w, r)
	})
}

// limitBody caps request bodies; Phase 0 routes take none, later ones stay small.
func limitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		next.ServeHTTP(w, r)
	})
}
