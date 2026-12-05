package builder

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"openharness/spec"
)

func TestRemoteBuild(t *testing.T) {
	var gotSecret, gotPath string
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSecret, gotPath = r.Header.Get(RemoteSecretHeader), r.URL.Path
		gotBody, _ = io.ReadAll(r.Body)
		w.Header().Set("X-Build-Ms", "42")
		_, _ = w.Write([]byte("BINARY"))
	}))
	defer srv.Close()
	t.Setenv("OPENHARNESS_REMOTE_BUILD_URL", srv.URL+"/")
	t.Setenv("OPENHARNESS_REMOTE_BUILD_SECRET", "s3cret")

	p, err := Build(context.Background(), spec.Default(), "linux", "arm64")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(p)
	b, _ := os.ReadFile(p)
	if string(b) != "BINARY" {
		t.Errorf("binary %q", b)
	}
	if gotSecret != "s3cret" || gotPath != "/compile" {
		t.Errorf("secret %q path %q", gotSecret, gotPath)
	}
	if !strings.Contains(string(gotBody), `"os":"linux"`) || !strings.Contains(string(gotBody), `"arch":"arm64"`) {
		t.Errorf("body %s", gotBody)
	}
}

func TestRemoteBuildErrors(t *testing.T) {
	status := 400
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"error":"nope"}`))
	}))
	defer srv.Close()
	t.Setenv("OPENHARNESS_REMOTE_BUILD_URL", srv.URL)

	// A refused spec is not retried locally.
	_, err := Build(context.Background(), spec.Default(), "linux", "amd64")
	if !errors.Is(err, ErrRemoteRejected) || !strings.Contains(err.Error(), "nope") {
		t.Fatalf("400: %v", err)
	}
	// A wrong secret (404) or an outage (5xx) is not the spec's fault.
	for _, status = range []int{404, 503} {
		_, err := remoteBuild(context.Background(), srv.URL, spec.Default(), "linux", "amd64")
		if err == nil || errors.Is(err, ErrRemoteRejected) {
			t.Errorf("%d: %v", status, err)
		}
	}
}

func TestRemoteBuildFallsBackToLocal(t *testing.T) {
	if testing.Short() {
		t.Skip("compiles a real binary")
	}
	if _, err := GoToolchain(); err != nil {
		t.Skip(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "down", http.StatusBadGateway)
	}))
	defer srv.Close()
	t.Setenv("OPENHARNESS_REMOTE_BUILD_URL", srv.URL)
	p, err := Build(context.Background(), spec.Default(), "linux", "amd64")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(p)
	if fi, _ := os.Stat(p); fi == nil || fi.Size() < 1<<20 {
		t.Errorf("local fallback produced no binary")
	}
}
