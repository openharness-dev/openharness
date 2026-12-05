package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"openharness/builder"
	"openharness/spec"
)

func artifactServer(t *testing.T, token string) (*artifacts, http.Handler) {
	t.Helper()
	s, err := newArtifacts(t.TempDir(), "", token)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /internal/artifacts", s.handleCreate)
	mux.HandleFunc("POST /internal/artifacts/{key}/link", s.handleLink)
	mux.HandleFunc("GET /dl/{token}/{file}", s.handleDownload)
	mux.HandleFunc("GET /signing-key.pub", s.handlePublicKey)
	return s, mux
}

func do(h http.Handler, method, path, auth, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", "Bearer "+auth)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestArtifactLinks(t *testing.T) {
	s, _ := artifactServer(t, "secret")
	m := artifactMeta{Key: strings.Repeat("ab", 32), Filename: "agent"}
	now := time.Unix(1_800_000_000, 0)
	dl, sig, exp := s.link(m, now)
	if !strings.HasSuffix(dl, "/agent") || sig != dl+".minisig" || !exp.Equal(now.Add(linkTTL)) {
		t.Fatalf("link = %s %s %v", dl, sig, exp)
	}
	tok := strings.Split(dl, "/")[2]
	if key, ok := s.checkLink(tok, now); !ok || key != m.Key {
		t.Fatal("fresh link rejected")
	}
	if _, ok := s.checkLink(tok, now.Add(linkTTL+time.Second)); ok {
		t.Fatal("expired link accepted")
	}
	parts := strings.Split(tok, ".")
	for _, bad := range []string{
		strings.Repeat("cd", 32) + "." + parts[1] + "." + parts[2], // other artifact
		parts[0] + "." + "9999999999" + "." + parts[2],             // extended expiry
		parts[0] + "." + parts[1] + ".AAAA",                        // forged mac
		"../../etc/passwd",
	} {
		if _, ok := s.checkLink(bad, now); ok {
			t.Errorf("tampered link %q accepted", bad)
		}
	}
	// Another deployment (different token) cannot mint links for this one.
	other, _ := artifactServer(t, "other-secret")
	otherDl, _, _ := other.link(m, now)
	if _, ok := s.checkLink(strings.Split(otherDl, "/")[2], now); ok {
		t.Fatal("link from another key accepted")
	}
}

func TestInternalEndpointsNeedToken(t *testing.T) {
	_, h := artifactServer(t, "secret")
	body := `{"spec":{"name":"x"},"os":"linux","arch":"amd64"}`
	for _, auth := range []string{"", "wrong"} {
		if rec := do(h, "POST", "/internal/artifacts", auth, body); rec.Code != 404 {
			t.Errorf("auth %q: %d", auth, rec.Code)
		}
	}
	_, disabled := artifactServer(t, "")
	if rec := do(disabled, "POST", "/internal/artifacts", "", body); rec.Code != 404 {
		t.Errorf("no token configured: %d", rec.Code)
	}
	if rec := do(h, "POST", "/internal/artifacts", "secret", `{"spec":{"name":"bad name!"},"os":"linux","arch":"amd64"}`); rec.Code != 400 {
		t.Errorf("invalid spec: %d", rec.Code)
	}
	if rec := do(h, "POST", "/internal/artifacts", "secret", `{"spec":{"name":"ok"},"os":"plan9","arch":"amd64"}`); rec.Code != 400 {
		t.Errorf("bad target: %d", rec.Code)
	}
	if rec := do(h, "GET", "/signing-key.pub", "", ""); rec.Code != 200 || !strings.HasPrefix(rec.Body.String(), "untrusted comment: minisign public key ") {
		t.Errorf("public key: %d %q", rec.Code, rec.Body.String())
	}
}

// TestArtifactBuildCacheDownload builds a real binary once, serves it from
// the cache the second time, and downloads it with its signature.
func TestArtifactBuildCacheDownload(t *testing.T) {
	if testing.Short() {
		t.Skip("builds a binary")
	}
	if _, err := builder.GoToolchain(); err != nil {
		t.Skip("no Go toolchain")
	}
	s, h := artifactServer(t, "secret")
	host := builder.HostTarget()
	body := `{"spec":{"name":"artifact-test"},"os":"` + host.OS + `","arch":"` + host.Arch + `"}`

	var first, second artifactResponse
	rec := do(h, "POST", "/internal/artifacts", "secret", body)
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &first) != nil || first.Cached {
		t.Fatalf("first build: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(h, "POST", "/internal/artifacts", "secret", body)
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &second) != nil || !second.Cached || second.Key != first.Key {
		t.Fatalf("second build should be cached: %d %s", rec.Code, rec.Body.String())
	}

	rec = do(h, "GET", first.DownloadURL, "", "")
	if rec.Code != 200 {
		t.Fatalf("download: %d %s", rec.Code, rec.Body.String())
	}
	sum := sha256.Sum256(rec.Body.Bytes())
	if hex.EncodeToString(sum[:]) != first.Sha256 || int64(rec.Body.Len()) != first.Size {
		t.Fatal("downloaded bytes don't match the recorded sha256 and size")
	}
	if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, first.Filename) {
		t.Fatalf("content-disposition = %q", cd)
	}
	sigRec := do(h, "GET", first.SignatureURL, "", "")
	if sigRec.Code != 200 || sigRec.Body.String() != first.Signature || !strings.Contains(first.Signature, "file:"+first.Filename) {
		t.Fatalf("signature: %d %q", sigRec.Code, sigRec.Body.String())
	}
	// The signature verifies against the published key, and not for other data.
	verify := func(data []byte) bool {
		// Ed25519 is deterministic: re-signing the same bytes must give
		// the same signature line as the stored one.
		re, err := s.signer.Sign(bytes.NewReader(data), first.Filename, first.CreatedAt)
		return err == nil && strings.Split(re, "\n")[1] == strings.Split(first.Signature, "\n")[1]
	}
	if !verify(rec.Body.Bytes()) || verify(append(rec.Body.Bytes(), 0)) {
		t.Fatal("signature does not match the downloaded file")
	}

	if rec := do(h, "GET", strings.Replace(first.DownloadURL, first.Filename, "other-file", 1), "", ""); rec.Code != 404 {
		t.Errorf("wrong file name: %d", rec.Code)
	}
	if rec := do(h, "POST", "/internal/artifacts/"+first.Key+"/link", "secret", ""); rec.Code != 200 {
		t.Errorf("relink: %d", rec.Code)
	}
	if rec := do(h, "POST", "/internal/artifacts/"+strings.Repeat("0", 64)+"/link", "secret", ""); rec.Code != 410 {
		t.Errorf("relink unknown: %d", rec.Code)
	}
	if n := s.prune(time.Now()); n != 0 {
		t.Errorf("pruned a fresh artifact")
	}
	if n := s.prune(time.Now().Add(artifactTTL + time.Hour)); n != 1 {
		t.Errorf("pruned %d stale artifacts, want 1", n)
	}
	if rec := do(h, "GET", first.DownloadURL, "", ""); rec.Code != 410 {
		t.Errorf("download after prune: %d", rec.Code)
	}
}

// A caller that gives up doesn't stop the build; asking again gets it.
func TestBuildOutlivesRequest(t *testing.T) {
	if testing.Short() {
		t.Skip("builds a binary")
	}
	if _, err := builder.GoToolchain(); err != nil {
		t.Skip("no Go toolchain")
	}
	s, _ := artifactServer(t, "secret")
	sp, err := spec.Parse([]byte(`{"name":"patient"}`))
	if err != nil {
		t.Fatal(err)
	}
	host := builder.HostTarget()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, _, err := s.get(ctx, sp, host.OS, host.Arch, false); err == nil {
		t.Fatal("a cancelled request got a build")
	}
	m, cached, err := s.get(t.Context(), sp, host.OS, host.Arch, false)
	if err != nil || !cached || m.Size == 0 {
		t.Fatalf("second request: %+v cached=%t %v", m, cached, err)
	}
}
