package main

// River polls Postgres every couple of seconds while it runs (plus its own
// leader-election and maintenance queries), which keeps a Neon database
// awake around the clock even though deploys are rare. So the job client
// runs only while there is work:
//
//   - the API pokes POST /internal/wake after it queues a job;
//   - the worker also starts on boot, when the earliest scheduled or
//     retrying job is due, and at least every few hours as a safety net;
//   - once no job has been available or running for a couple of minutes,
//     the client stops and the database can scale to zero.

import (
	"context"
	"log/slog"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"
)

// jobClient starts and stops job processing (a *river.Client).
type jobClient interface {
	Start(ctx context.Context) error
	Stop(ctx context.Context) error
}

// jobQueue answers what the runner needs to know about the queue.
type jobQueue interface {
	// Busy reports whether a job is waiting or running.
	Busy(ctx context.Context) (bool, error)
	// NextScheduled is when the earliest scheduled or retrying job is due.
	NextScheduled(ctx context.Context) (time.Time, bool, error)
}

type jobRunner struct {
	client   jobClient
	queue    jobQueue
	wake     chan struct{}
	settle   time.Duration // the queue must stay empty this long before stopping
	check    time.Duration // how often to look at the queue while running
	maxSleep time.Duration // longest stop without a wake
	retry    time.Duration // wait after a failed start
	log      *slog.Logger
}

func newJobRunner(c jobClient, q jobQueue, log *slog.Logger) *jobRunner {
	return &jobRunner{
		client: c, queue: q, wake: make(chan struct{}, 1), log: log,
		settle: 2 * time.Minute, check: 5 * time.Second, maxSleep: 6 * time.Hour, retry: time.Minute,
	}
}

// Wake asks the runner to start (or keep running). It never blocks.
func (r *jobRunner) Wake() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

// Run starts and stops the job client until ctx ends.
func (r *jobRunner) Run(ctx context.Context) {
	for ctx.Err() == nil {
		if err := r.client.Start(ctx); err != nil {
			r.log.Error("start jobs", "err", err.Error())
			r.sleep(ctx, r.retry)
			continue
		}
		r.log.Info("jobs running")
		r.drain(ctx)
		next := r.nextDue(ctx)
		sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		if err := r.client.Stop(sctx); err != nil {
			r.log.Error("stop jobs", "err", err.Error())
		}
		cancel()
		if ctx.Err() != nil {
			return
		}
		r.log.Info("jobs idle; the database can sleep", "next_check_in", next.Round(time.Second).String())
		r.sleep(ctx, next)
	}
}

// sleep returns after d, on a wake, or when ctx ends.
func (r *jobRunner) sleep(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-r.wake:
	case <-t.C:
	}
}

// drain returns once no job has been available or running for r.settle.
func (r *jobRunner) drain(ctx context.Context) {
	t := time.NewTicker(r.check)
	defer t.Stop()
	var emptySince time.Time
	for {
		if r.busy(ctx) {
			emptySince = time.Time{}
		} else if emptySince.IsZero() {
			emptySince = time.Now()
		} else if time.Since(emptySince) >= r.settle {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-r.wake:
			emptySince = time.Time{}
		case <-t.C:
		}
	}
}

// busy reports whether a job is waiting or running. When unsure (the query
// failed) it says yes, so the client keeps running.
func (r *jobRunner) busy(ctx context.Context) bool {
	busy, err := r.queue.Busy(ctx)
	if err != nil {
		r.log.Warn("check job queue", "err", err.Error())
		return true
	}
	return busy
}

// nextDue is how long to stop for: until the earliest scheduled or retrying
// job, at most r.maxSleep.
func (r *jobRunner) nextDue(ctx context.Context) time.Duration {
	at, ok, err := r.queue.NextScheduled(ctx)
	if err != nil {
		r.log.Warn("check scheduled jobs", "err", err.Error())
		return 5 * time.Minute
	}
	if !ok {
		return r.maxSleep
	}
	d := time.Until(at)
	switch {
	case d < time.Second:
		return time.Second
	case d > r.maxSleep:
		return r.maxSleep
	}
	return d
}

// riverQueue reads River's job table, counting only the queues this worker
// processes: a job in someone else's queue would otherwise keep it (and the
// database) awake for good.
type riverQueue struct {
	client interface {
		JobList(ctx context.Context, params *river.JobListParams) (*river.JobListResult, error)
	}
	queues []string
}

func (q riverQueue) Busy(ctx context.Context) (bool, error) {
	res, err := q.client.JobList(ctx, river.NewJobListParams().Queues(q.queues...).
		States(rivertype.JobStateAvailable, rivertype.JobStateRunning, rivertype.JobStatePending).First(1))
	if err != nil {
		return false, err
	}
	return len(res.Jobs) > 0, nil
}

func (q riverQueue) NextScheduled(ctx context.Context) (time.Time, bool, error) {
	res, err := q.client.JobList(ctx, river.NewJobListParams().Queues(q.queues...).
		States(rivertype.JobStateScheduled, rivertype.JobStateRetryable).
		OrderBy(river.JobListOrderByScheduledAt, river.SortOrderAsc).First(1))
	if err != nil || len(res.Jobs) == 0 {
		return time.Time{}, false, err
	}
	return res.Jobs[0].ScheduledAt, true, nil
}
