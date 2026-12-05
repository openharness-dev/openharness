// Command api is the OpenHarness control-plane API (see the production plan).
// It is internal: only the Next.js web app calls it, over the private network.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Set at build time with -ldflags "-X main.version=… -X main.commit=…".
var (
	version = "dev"
	commit  = "unknown"
)

// pool adapts *pgxpool.Pool to the server's interfaces.
type pool struct{ *pgxpool.Pool }

// AppliedMigrations counts rows in Drizzle's migration journal.
func (p pool) AppliedMigrations(ctx context.Context) (int, error) {
	var n int
	err := p.QueryRow(ctx, `SELECT count(*) FROM drizzle.__drizzle_migrations`).Scan(&n)
	return n, err
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			return n
		}
	}
	return def
}

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe /healthz on the local port and exit (container health checks)")
	genKey := flag.Bool("gen-oidc-key", false, "print a new OIDC_SIGNING_KEY value and exit")
	flag.Parse()
	if *genKey {
		k, err := GenerateOIDCKey()
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Println(k)
		return
	}
	addr := net.JoinHostPort(env("HOST", "0.0.0.0"), env("PORT", "8080"))

	if *healthcheck {
		c := &http.Client{Timeout: 3 * time.Second}
		resp, err := c.Get("http://" + net.JoinHostPort("127.0.0.1", env("PORT", "8080")) + "/healthz")
		if err != nil || resp.StatusCode != http.StatusOK {
			fmt.Fprintln(os.Stderr, "unhealthy:", err)
			os.Exit(1)
		}
		return
	}

	level := slog.LevelInfo
	if env("LOG_LEVEL", "info") == "debug" {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewJSONHandler(os.Stderr, &slog.HandlerOptions{Level: level}))

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	s := &Server{log: log, started: time.Now(), version: version, commit: commit,
		cloud: newAWSVerifier(), runDomain: env("RUN_DOMAIN", "run.openharness.tech"), workerToken: os.Getenv("WORKER_INTERNAL_TOKEN"), downloadLimit: envInt("MAX_DOWNLOADABLE_HARNESSES", 1)}
	s.waker = newWorkerWaker(env("WORKER_INTERNAL_URL", "http://worker:8090"), os.Getenv("WORKER_INTERNAL_TOKEN"), log)
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		cfg, err := pgxpool.ParseConfig(dsn)
		if err != nil {
			log.Error("invalid DATABASE_URL", "err", err.Error())
			os.Exit(1)
		}
		cfg.MaxConns = 5                      // Neon's free tier allows few connections; the pooled URL multiplexes them
		cfg.MaxConnIdleTime = 4 * time.Minute // under Neon's 5-minute suspend, so no request gets a connection it closed
		// Unnamed prepared statements only: safe behind Neon's pooler
		// (PgBouncer in transaction mode).
		cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
		p, err := pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			log.Error("database pool", "err", err.Error())
			os.Exit(1)
		}
		defer p.Close()
		s.db, s.migs, s.store, s.harnesses, s.deploys = pool{p}, pool{p}, pool{p}, pool{p}, pool{p}
		// River's tables via its own migrator; a failure leaves the rest of
		// the API working and deploy routes answering 503.
		if jobs, err := NewRiverJobs(ctx, p); err != nil {
			log.Error("job queue unavailable; cloud deployments disabled", "err", err.Error())
		} else {
			s.jobs = jobs
		}
	} else {
		log.Warn("DATABASE_URL not set; /readyz will report not_ready")
	}
	// Signed builds of saved versions come from the builder service over the
	// private network; the token is shared with it (OPENHARNESS_INTERNAL_TOKEN there).
	if tok := os.Getenv("BUILDER_INTERNAL_TOKEN"); tok != "" {
		s.builds = NewBuildService(env("BUILDER_INTERNAL_URL", "http://builder:7070"), tok)
	} else {
		log.Warn("BUILDER_INTERNAL_TOKEN not set; version builds will answer 503")
	}
	// Access tokens are issued by the web app; AUTH_ISSUER is its public URL
	// (the token's iss), and the keys come from its JWKS over the private network.
	if issuer := os.Getenv("AUTH_ISSUER"); issuer != "" {
		s.verifier = NewVerifier(env("AUTH_JWKS_URL", "http://web:3000/api/auth/jwks"), issuer)
		// Our OIDC issuer for cloud connections lives under the same site.
		o, ephemeral, err := NewOIDCIssuer(env("OIDC_ISSUER", strings.TrimRight(issuer, "/")+"/oidc"), os.Getenv("OIDC_SIGNING_KEY"))
		if err != nil {
			// Only cloud connections need it; the rest of the API keeps working.
			log.Error("OIDC issuer; cloud deployments disabled", "err", err.Error())
		}
		if ephemeral {
			log.Warn("OIDC_SIGNING_KEY not set; using a throwaway key, so cloud connections stop working after a restart")
		}
		s.oidc = o
	} else {
		log.Warn("AUTH_ISSUER not set; authenticated routes will answer 503")
	}

	srv := &http.Server{
		Addr:              addr,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()
	log.Info("api listening", "addr", addr, "version", version, "commit", commit)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("server", "err", err.Error())
		os.Exit(1)
	}
}
