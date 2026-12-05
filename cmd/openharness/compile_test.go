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

func TestCompilerRole(t *testing.T) {
	a := &app{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	h := a.routes("compiler")
	post := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("POST", "/compile", strings.NewReader(body)))
		return rec
	}
	sp, _ := json.Marshal(spec.Default())
	for name, body := range map[string]string{
		"not json":     "{",
		"no spec":      `{"os":"linux","arch":"amd64"}`,
		"bad target":   `{"spec":` + string(sp) + `,"os":"plan9","arch":"386"}`,
		"invalid spec": `{"spec":{"name":""},"os":"linux","arch":"amd64"}`,
	} {
		if rec := post(body); rec.Code != 400 {
			t.Errorf("%s: status %d, want 400", name, rec.Code)
		}
	}
	// Nothing but compiles and health checks in this role.
	for _, path := range []string{"/api/preview", "/internal/artifacts", "/signing-key.pub", "/"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("POST", path, nil))
		if rec.Code != 404 && rec.Code != 405 {
			t.Errorf("%s: status %d, want 404", path, rec.Code)
		}
	}
	if testing.Short() {
		return
	}
	rec := post(`{"spec":` + string(sp) + `,"os":"linux","arch":"amd64"}`)
	if rec.Code != 200 || rec.Body.Len() < 1<<20 || rec.Header().Get("X-Build-Ms") == "" {
		t.Errorf("compile: status %d, %d bytes", rec.Code, rec.Body.Len())
	}
}
