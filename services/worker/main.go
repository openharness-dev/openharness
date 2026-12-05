// Command worker runs OpenHarness's background jobs: deploying agents into
// customers' cloud accounts (Pulumi Automation API), syncing their secrets
// and removing them. Jobs come from River (Postgres), queued by the API.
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
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"

	"openharness/internal/objstore"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	health := flag.Bool("healthcheck", false, "probe /healthz on the local port and exit")
	flag.Parse()
	port := env("PORT", "8090")
	if *health {
		c := &http.Client{Timeout: 3 * time.Second}
		res, err := c.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/healthz")
		if err != nil || res.StatusCode != 200 {
			fmt.Fprintln(os.Stderr, "unhealthy:", err)
			os.Exit(1)
		}
		return
	}
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dsn := env("DATABASE_URL_UNPOOLED", os.Getenv("DATABASE_URL"))
	if dsn == "" {
		log.Error("DATABASE_URL is required")
		os.Exit(1)
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		log.Error("invalid DATABASE_URL", "err", err.Error())
		os.Exit(1)
	}
	cfg.MaxConns = 4
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		log.Error("database", "err", err.Error())
		os.Exit(1)
	}
	defer pool.Close()

	missing := []string{}
	for _, k := range []string{"SITE_URL", "WORKER_INTERNAL_TOKEN", "BUILDER_INTERNAL_TOKEN", "PULUMI_CONFIG_PASSPHRASE"} {
		if os.Getenv(k) == "" {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		log.Warn("deploy jobs will fail until these are set", "missing", missing)
	}
	d := &deployer{
		store: store{pool},
		prov: &pulumiProvisioner{
			backendURL: env("PULUMI_BACKEND_URL", "file:///data/pulumi"),
			passphrase: os.Getenv("PULUMI_CONFIG_PASSPHRASE"),
			workDir:    env("WORKER_TMP_DIR", os.TempDir()),
		},
		builder:   &httpBuilder{base: env("BUILDER_INTERNAL_URL", "http://builder:7070"), token: os.Getenv("BUILDER_INTERNAL_TOKEN"), client: &http.Client{Timeout: 10 * time.Minute}},
		minter:    &apiMinter{base: env("API_INTERNAL_URL", "http://api:8080"), token: os.Getenv("WORKER_INTERNAL_TOKEN"), client: &http.Client{Timeout: 15 * time.Second}},
		health:    waitHealthy(&http.Client{Timeout: 10 * time.Second}),
		siteURL:   os.Getenv("SITE_URL"),
		runDomain: env("RUN_DOMAIN", "run.openharness.tech"),
		log:       log,
		healthFor: 10 * time.Minute,
	}
	if tok, zone := os.Getenv("CLOUDFLARE_API_TOKEN"), os.Getenv("CLOUDFLARE_ZONE_ID"); tok != "" && zone != "" {
		d.dns = newCloudflareDNS(tok, zone)
	} else {
		log.Warn("CLOUDFLARE_API_TOKEN/CLOUDFLARE_ZONE_ID not set; deployments get <ip>.sslip.io hostnames")
	}

	// Optional copies in object storage: deployment state and nightly
	// database dumps. A bad setting is reported, not fatal.
	backups, err := objstore.New(os.Getenv("OPENHARNESS_R2_ENDPOINT"), os.Getenv("OPENHARNESS_R2_BUCKET"),
		os.Getenv("OPENHARNESS_R2_KEY_ID"), os.Getenv("OPENHARNESS_R2_SECRET"))
	switch {
	case err != nil:
		log.Error("BACKUPS DISABLED", "err", err.Error())
	case backups == nil:
		log.Warn("OPENHARNESS_R2_* not set; deployment state and the database are not backed up by this worker")
	default:
		d.prov.(*pulumiProvisioner).backups = backups
		go (&dbBackup{store: backups, cfg: cfg.ConnConfig, pgDump: env("PG_DUMP", "pg_dump"), tmp: env("WORKER_TMP_DIR", os.TempDir()), log: log}).loop(ctx)
	}

	workers := river.NewWorkers()
	river.AddWorker(workers, &DeploymentWorker{d: d})
	client, err := river.NewClient(riverpgxv5.New(pool), &river.Config{
		Queues:  map[string]river.QueueConfig{"deployments": {MaxWorkers: 2}},
		Workers: workers,
		// Poll rather than LISTEN, which a transaction-mode pooler can't carry.
		PollOnly:          true,
		FetchPollInterval: 2 * time.Second,
		Logger:            log,
	})
	if err != nil {
		log.Error("job client", "err", err.Error())
		os.Exit(1)
	}
	if err := client.Start(ctx); err != nil {
		log.Error("start jobs (has the API created River's tables?)", "err", err.Error())
		os.Exit(1)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"status":"ok"}`)) })
	srv := &http.Server{Addr: net.JoinHostPort(env("HOST", "0.0.0.0"), port), Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_ = client.Stop(sctx)
		_ = srv.Shutdown(sctx)
	}()
	log.Info("worker running", "addr", srv.Addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("health server", "err", err.Error())
		os.Exit(1)
	}
}
