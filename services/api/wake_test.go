package main

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestWorkerWaker(t *testing.T) {
	got := make(chan string, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.Method + " " + r.URL.Path + " " + r.Header.Get("Authorization")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	newWorkerWaker(srv.URL+"/", "tok", log).Wake()
	select {
	case g := <-got:
		if g != "POST /internal/wake Bearer tok" {
			t.Errorf("request %q", g)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no wake request")
	}

	// Unconfigured or nil wakers do nothing (and don't panic).
	var nilWaker *workerWaker
	nilWaker.Wake()
	newWorkerWaker("", "tok", log).Wake()
	newWorkerWaker(srv.URL, "", log).Wake()
	select {
	case g := <-got:
		t.Errorf("unexpected request %q", g)
	case <-time.After(100 * time.Millisecond):
	}
}
