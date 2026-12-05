package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"

	"openharness/spec"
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

// In edge mode (one container per test instance, behind the Worker), the
// instance takes the ID the Worker sends and a container holds only one.
func TestEdgePreviewID(t *testing.T) {
	a := &app{cfg: config{public: true, edge: true, maxPreviews: 1, previewsPerIP: 2}, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	defer a.closeAll()
	h := a.routes("preview")
	b, _ := json.Marshal(map[string]any{"spec": spec.Default()})
	post := func(id string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/preview", strings.NewReader(string(b)))
		if id != "" {
			req.Header.Set(edgePreviewIDHeader, id)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	for _, bad := range []string{"", "p123", "../etc", "pZZZZZZZZZZZZZZZZZZZZZZZZ"} {
		if rec := post(bad); rec.Code != 400 {
			t.Errorf("id %q: status %d, want 400", bad, rec.Code)
		}
	}
	id := "p0123456789abcdef01234567"
	rec := post(id)
	if rec.Code != 200 {
		t.Fatalf("start: status %d: %s", rec.Code, rec.Body)
	}
	var got struct{ ID, BaseURL string }
	_ = json.Unmarshal(rec.Body.Bytes(), &got)
	if got.ID != id || got.BaseURL != "/preview/"+id+"/v1" {
		t.Errorf("got id %q baseUrl %q", got.ID, got.BaseURL)
	}
	if rec := post("pfedcba9876543210fedcba98"); rec.Code != 409 {
		t.Errorf("second instance: status %d, want 409", rec.Code)
	}
	req := httptest.NewRequest("GET", "/preview/"+id+"/v1/models", nil)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Errorf("models: status %d, want 200", rec.Code)
	}
}
