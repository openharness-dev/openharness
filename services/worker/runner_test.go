package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type fakeJobs struct {
	mu        sync.Mutex
	starts    int
	stops     int
	running   bool
	busy      bool
	busyErr   error
	next      time.Time
	startErrs int // fail this many starts first
}

func (f *fakeJobs) Start(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.startErrs > 0 {
		f.startErrs--
		return errors.New("no tables yet")
	}
	f.starts++
	f.running = true
	return nil
}

func (f *fakeJobs) Stop(context.Context) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.stops++
	f.running = false
	return nil
}

func (f *fakeJobs) Busy(context.Context) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.busy, f.busyErr
}

func (f *fakeJobs) NextScheduled(context.Context) (time.Time, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.next, !f.next.IsZero(), nil
}

func (f *fakeJobs) set(fn func(*fakeJobs)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	fn(f)
}

func (f *fakeJobs) state() (starts, stops int, running bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.starts, f.stops, f.running
}

func testRunner(f *fakeJobs) *jobRunner {
	r := newJobRunner(f, f, slog.New(slog.NewTextHandler(io.Discard, nil)))
	r.settle, r.check, r.maxSleep, r.retry = 40*time.Millisecond, 5*time.Millisecond, time.Hour, 10*time.Millisecond
	return r
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

func TestRunnerStopsWhenIdleAndWakes(t *testing.T) {
	f := &fakeJobs{}
	r := testRunner(f)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.Run(ctx); close(done) }()

	// Starts on boot, then stops once the queue has stayed empty.
	waitFor(t, "first stop", func() bool { s, st, run := f.state(); return s == 1 && st == 1 && !run })
	// Stays stopped (maxSleep is an hour) until woken.
	time.Sleep(60 * time.Millisecond)
	if s, _, _ := f.state(); s != 1 {
		t.Fatalf("started %d times without a wake", s)
	}
	r.Wake()
	waitFor(t, "second start", func() bool { s, _, _ := f.state(); return s == 2 })
	waitFor(t, "second stop", func() bool { _, st, run := f.state(); return st == 2 && !run })

	cancel()
	<-done
}

func TestRunnerKeepsRunningWhileBusy(t *testing.T) {
	f := &fakeJobs{busy: true}
	r := testRunner(f)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.Run(ctx); close(done) }()

	waitFor(t, "start", func() bool { s, _, _ := f.state(); return s == 1 })
	time.Sleep(120 * time.Millisecond) // three settle periods
	if _, st, run := f.state(); st != 0 || !run {
		t.Fatalf("stopped while a job was running")
	}
	// A failing queue check also counts as busy.
	f.set(func(f *fakeJobs) { f.busy, f.busyErr = false, errors.New("db down") })
	time.Sleep(120 * time.Millisecond)
	if _, st, _ := f.state(); st != 0 {
		t.Fatalf("stopped while the queue could not be read")
	}
	f.set(func(f *fakeJobs) { f.busyErr = nil })
	waitFor(t, "stop once idle", func() bool { _, st, _ := f.state(); return st == 1 })

	// Shutting down stops a running client.
	r.Wake()
	waitFor(t, "restart", func() bool { s, _, _ := f.state(); return s == 2 })
	cancel()
	<-done
	if _, _, run := f.state(); run {
		t.Fatal("still running after shutdown")
	}
}

func TestRunnerWakesForScheduledJobs(t *testing.T) {
	f := &fakeJobs{}
	r := testRunner(f)
	f.next = time.Now().Add(time.Second) // a retry due soon
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go r.Run(ctx)
	waitFor(t, "first stop", func() bool { _, st, _ := f.state(); return st == 1 })
	f.set(func(f *fakeJobs) { f.next = time.Time{} })
	waitFor(t, "start for the retry", func() bool { s, _, _ := f.state(); return s == 2 })
}

func TestRunnerRetriesAFailedStart(t *testing.T) {
	f := &fakeJobs{startErrs: 2}
	r := testRunner(f)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go r.Run(ctx)
	waitFor(t, "start after retries", func() bool { s, _, _ := f.state(); return s == 1 })
}

func TestNextDue(t *testing.T) {
	f := &fakeJobs{}
	r := testRunner(f)
	if d := r.nextDue(context.Background()); d != r.maxSleep {
		t.Errorf("nothing scheduled: %v", d)
	}
	f.next = time.Now().Add(10 * time.Minute)
	if d := r.nextDue(context.Background()); d < 9*time.Minute || d > 10*time.Minute {
		t.Errorf("in 10 minutes: %v", d)
	}
	f.next = time.Now().Add(-time.Minute)
	if d := r.nextDue(context.Background()); d != time.Second {
		t.Errorf("overdue: %v", d)
	}
	f.next = time.Now().Add(48 * time.Hour)
	if d := r.nextDue(context.Background()); d != r.maxSleep {
		t.Errorf("far off: %v", d)
	}
}

func TestWakeHandler(t *testing.T) {
	woke := 0
	h := wakeHandler("tok", func() { woke++ })
	for _, c := range []struct {
		auth string
		want int
	}{{"", 404}, {"Bearer nope", 404}, {"tok", 404}, {"Bearer tok", 204}} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/internal/wake", nil)
		if c.auth != "" {
			req.Header.Set("Authorization", c.auth)
		}
		h.ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("auth %q: %d, want %d", c.auth, rec.Code, c.want)
		}
	}
	if woke != 1 {
		t.Errorf("woke %d times", woke)
	}
	// No token configured: never wakes.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/internal/wake", nil)
	req.Header.Set("Authorization", "Bearer ")
	wakeHandler("", func() { woke++ }).ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound || woke != 1 {
		t.Errorf("no token: %d, woke %d", rec.Code, woke)
	}
}
