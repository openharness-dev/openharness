package main

// The deploy worker runs its job queue only while there is work, so the
// database can scale to zero between deploys (services/worker/runner.go).
// After the API commits a job it pokes the worker; if the poke is lost
// (the worker is restarting, say), the worker still finds the job when it
// starts or on its slow periodic check.

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

type workerWaker struct {
	url    string // WORKER_INTERNAL_URL, e.g. http://worker:8090; empty disables
	token  string // WORKER_INTERNAL_TOKEN
	client *http.Client
	log    *slog.Logger
}

func newWorkerWaker(url, token string, log *slog.Logger) *workerWaker {
	return &workerWaker{url: strings.TrimRight(url, "/"), token: token, client: &http.Client{Timeout: 5 * time.Second}, log: log}
}

// Wake tells the worker a job is waiting. It never blocks the request.
func (w *workerWaker) Wake() {
	if w == nil || w.url == "" || w.token == "" {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url+"/internal/wake", nil)
		if err != nil {
			return
		}
		req.Header.Set("Authorization", "Bearer "+w.token)
		res, err := w.client.Do(req)
		if err != nil {
			w.log.Warn("wake deploy worker", "err", err.Error())
			return
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			w.log.Warn("wake deploy worker", "status", res.StatusCode)
		}
	}()
}
