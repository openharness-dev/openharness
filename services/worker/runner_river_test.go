package main

import (
	"context"
	"io"
	"log/slog"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"
)

type runnerTestArgs struct{ N int }

func (runnerTestArgs) Kind() string { return "runner_test" }
func (runnerTestArgs) InsertOpts() river.InsertOpts {
	return river.InsertOpts{Queue: "runner_test"}
}

type otherQueueArgs struct{}

func (otherQueueArgs) Kind() string                 { return "runner_test_other" }
func (otherQueueArgs) InsertOpts() river.InsertOpts { return river.InsertOpts{Queue: "someone_else"} }

type runnerTestWorker struct {
	river.WorkerDefaults[runnerTestArgs]
	done *atomic.Int32
}

func (w *runnerTestWorker) Work(ctx context.Context, job *river.Job[runnerTestArgs]) error {
	w.done.Add(1)
	return nil
}

// With real River and Postgres: the client stops once idle, a job queued
// while it is stopped runs after a wake, and it stops again afterwards.
func TestRunnerWithRiver(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	cfg, _ := pgxpool.ParseConfig(dsn)
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	drv := riverpgxv5.New(pool)
	m, err := rivermigrate.New(drv, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Migrate(ctx, rivermigrate.DirectionUp, nil); err != nil {
		t.Fatal(err)
	}

	var done atomic.Int32
	workers := river.NewWorkers()
	river.AddWorker(workers, &runnerTestWorker{done: &done})
	client, err := river.NewClient(drv, &river.Config{
		Queues:            map[string]river.QueueConfig{"runner_test": {MaxWorkers: 1}},
		Workers:           workers,
		PollOnly:          true,
		FetchPollInterval: 100 * time.Millisecond,
		Logger:            slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	inserter, err := river.NewClient(drv, &river.Config{})
	if err != nil {
		t.Fatal(err)
	}

	var started, stopped atomic.Int32
	counted := &countingClient{jobClient: client, started: &started, stopped: &stopped}
	r := newJobRunner(counted, riverQueue{client, []string{"runner_test"}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	r.settle, r.check, r.maxSleep = 300*time.Millisecond, 50*time.Millisecond, time.Hour
	runCtx, stop := context.WithCancel(ctx)
	runDone := make(chan struct{})
	go func() { r.Run(runCtx); close(runDone) }()

	// A job in a queue this worker doesn't process must not keep it awake.
	if _, err := inserter.Insert(ctx, otherQueueArgs{}, nil); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "idle stop", func() bool { return stopped.Load() == 1 })
	if _, err := inserter.Insert(ctx, runnerTestArgs{N: 1}, nil); err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	if done.Load() != 0 {
		t.Fatal("job ran while the client was stopped")
	}
	r.Wake()
	waitFor(t, "job done", func() bool { return done.Load() == 1 })
	waitFor(t, "stop after the job", func() bool { return stopped.Load() == 2 })
	if started.Load() != 2 {
		t.Errorf("started %d times, want 2", started.Load())
	}
	stop()
	<-runDone
}

type countingClient struct {
	jobClient
	started, stopped *atomic.Int32
}

func (c *countingClient) Start(ctx context.Context) error {
	err := c.jobClient.Start(ctx)
	if err == nil {
		c.started.Add(1)
	}
	return err
}

func (c *countingClient) Stop(ctx context.Context) error {
	err := c.jobClient.Stop(ctx)
	c.stopped.Add(1)
	return err
}
