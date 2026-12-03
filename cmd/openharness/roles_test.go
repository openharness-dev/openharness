package main

import (
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
)

// The preview role must not serve the builder's endpoints (it has no
// signing key or token to protect them with), and the builder role must
// not run visitors' agents.
func TestRoles(t *testing.T) {
	arts, err := newArtifacts(t.TempDir(), "", "tok")
	if err != nil {
		t.Fatal(err)
	}
	spec := `{"spec":{"name":"has spaces!"}}`
	cases := []struct {
		method, path, body    string
		all, builder, preview int
	}{
		{"GET", "/healthz", "", 200, 200, 200},
		{"GET", "/api/catalog", "", 200, 200, 404},
		{"GET", "/signing-key.pub", "", 200, 200, 404},
		{"POST", "/internal/artifacts", "{}", 404, 404, 404}, // no token sent
		{"GET", "/app.js", "", 200, 200, 404},
		{"POST", "/api/preview", spec, 400, 404, 400}, // reaches the handler (invalid spec) or doesn't
		{"GET", "/preview/pnope/v1/models", "", 404, 404, 404},
	}
	for _, role := range []string{"all", "builder", "preview"} {
		a := &app{cfg: config{maxPreviews: 4, previewsPerIP: 2}, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
		if role != "preview" {
			a.arts = arts
		}
		h := a.routes(role)
		for _, c := range cases {
			want := map[string]int{"all": c.all, "builder": c.builder, "preview": c.preview}[role]
			req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != want {
				t.Errorf("role %s: %s %s = %d, want %d", role, c.method, c.path, rec.Code, want)
			}
		}
	}
}
