package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"openharness/internal/objstore"
	"openharness/internal/objstore/objtest"
)

// seed puts a finished build on local disk, as build() leaves it.
func seed(t *testing.T, s *artifacts, key, data string) artifactMeta {
	t.Helper()
	m := artifactMeta{Key: key, Filename: "agent-linux-amd64", Sha256: "x", Size: int64(len(data)), Signature: "sig", CreatedAt: time.Now().UTC()}
	bin, meta := s.paths(key)
	b, _ := json.Marshal(m)
	if os.WriteFile(bin, []byte(data), 0o600) != nil || os.WriteFile(meta, b, 0o600) != nil {
		t.Fatal("seed")
	}
	return m
}

func TestArtifactsInObjectStorage(t *testing.T) {
	r2 := objtest.New(t)
	newStore := func() *objstore.Store {
		st, err := objstore.New(r2.URL, "bucket", "id", "secret")
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	s, h := artifactServer(t, "secret")
	s.log = slog.New(slog.NewTextHandler(io.Discard, nil))
	key := strings.Repeat("ab", 32)
	m := seed(t, s, key, "binary")

	// Storage down: nothing moves, downloads still come from local disk.
	s.store = newStore()
	r2.SetDown(true)
	if n := s.offloadAll(t.Context()); n != 0 {
		t.Fatalf("moved %d while down", n)
	}
	dl, _, _ := s.link(m, time.Now())
	if rec := do(h, "GET", dl, "", ""); rec.Code != 200 || rec.Body.String() != "binary" {
		t.Fatalf("local fallback: %d %q", rec.Code, rec.Body.String())
	}

	// Back up: the build moves, the local copy goes, the link redirects.
	r2.SetDown(false)
	if n := s.offloadAll(t.Context()); n != 1 || len(r2.Keys()) != 2 {
		t.Fatalf("moved %d, stored %v", n, r2.Keys())
	}
	bin, _ := s.paths(key)
	if _, err := os.Stat(bin); err == nil {
		t.Fatal("local copy kept")
	}
	check := func(h http.Handler, dl string) {
		t.Helper()
		rec := do(h, "GET", dl, "", "")
		if rec.Code != 302 {
			t.Fatalf("download: %d %s", rec.Code, rec.Body.String())
		}
		res, err := http.Get(rec.Header().Get("Location"))
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		if string(b) != "binary" || !strings.Contains(res.Header.Get("Content-Disposition"), m.Filename) {
			t.Fatalf("from storage: %q %v", b, res.Header)
		}
	}
	check(h, dl)
	if rec := do(h, "GET", dl+".minisig", "", ""); rec.Code != 200 || rec.Body.String() != "sig" {
		t.Fatalf("signature: %d", rec.Code)
	}

	// A new server with an empty disk finds the build in storage.
	s2, h2 := artifactServer(t, "secret")
	s2.store = newStore()
	if rec := do(h2, "POST", "/internal/artifacts/"+key+"/link", "secret", ""); rec.Code != 200 {
		t.Fatalf("relink on a new server: %d %s", rec.Code, rec.Body.String())
	}
	dl2, _, _ := s2.link(m, time.Now())
	check(h2, dl2)

	// Storage switched off again: the build is not offered, so it is rebuilt.
	s2.store = nil
	if _, ok := s2.load(key); ok {
		t.Fatal("offered a build it cannot serve")
	}

	// After the retention period both copies go.
	for _, k := range r2.Keys() {
		r2.Age(k, artifactTTL+48*time.Hour)
	}
	if n := s.prune(time.Now().Add(artifactTTL + time.Hour)); n != 1 || len(r2.Keys()) != 0 {
		t.Fatalf("pruned %d, left %v", n, r2.Keys())
	}
	if _, ok := s.load("../../etc/passwd"); ok {
		t.Fatal("path traversal")
	}
}
