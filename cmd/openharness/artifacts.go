package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"openharness/builder"
	"openharness/spec"
)

// Artifacts: builds for saved harness versions. The control-plane API asks
// for one over the private network (POST /internal/artifacts, bearer token);
// the result is cached by (canonical spec, target), signed in minisign
// format, and handed out through download links that expire after 10
// minutes (GET /dl/<key>.<expiry>.<hmac>/<filename>). Anyone can verify a
// file against the public key at /signing-key.pub.

const (
	linkTTL      = 10 * time.Minute
	artifactTTL  = 30 * 24 * time.Hour // unused artifacts are removed after this
	internalBody = 2 << 20
)

var artifactKeyRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

type artifactMeta struct {
	Key       string    `json:"key"`
	Filename  string    `json:"filename"`
	Sha256    string    `json:"sha256"`
	Size      int64     `json:"size"`
	Signature string    `json:"signature"`
	Target    string    `json:"target"`
	Docker    bool      `json:"docker"`
	CreatedAt time.Time `json:"createdAt"`
}

type artifacts struct {
	dir     string
	signer  *builder.Signer
	token   string // shared with the API; empty disables /internal
	linkKey []byte

	mu       sync.Mutex
	inflight map[string]*inflightBuild
}

type inflightBuild struct {
	done chan struct{}
	meta artifactMeta
	err  error
}

func newArtifacts(dataDir, signingSeed, token string) (*artifacts, error) {
	signer, err := builder.LoadSigner(signingSeed, filepath.Join(dataDir, "signing.key"))
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(dataDir, "artifacts")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	// Download links are signed with a key derived from the internal token,
	// so links stay valid across restarts and only this deployment can mint them.
	k := sha256.Sum256([]byte("openharness download links\x00" + token))
	return &artifacts{dir: dir, signer: signer, token: token, linkKey: k[:], inflight: map[string]*inflightBuild{}}, nil
}

func (s *artifacts) authorized(r *http.Request) bool {
	if s.token == "" {
		return false
	}
	got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return ok && subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) == 1
}

// cacheKey identifies an artifact: the canonical spec (struct field order,
// defaults applied) plus the target and bundle kind.
func cacheKey(s *spec.Spec, goos, goarch string, docker bool) (string, error) {
	canon, err := json.Marshal(s)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	fmt.Fprintf(h, "openharness artifact v1\n%s/%s docker=%t\n", goos, goarch, docker)
	h.Write(canon)
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (s *artifacts) paths(key string) (bin, meta string) {
	return filepath.Join(s.dir, key+".bin"), filepath.Join(s.dir, key+".json")
}

func (s *artifacts) load(key string) (artifactMeta, bool) {
	var m artifactMeta
	_, metaPath := s.paths(key)
	b, err := os.ReadFile(metaPath)
	if err != nil || json.Unmarshal(b, &m) != nil {
		return m, false
	}
	return m, true
}

// get returns a cached artifact or builds, signs and stores it. Concurrent
// requests for the same key share one build.
func (s *artifacts) get(ctx context.Context, sp *spec.Spec, goos, goarch string, docker bool) (artifactMeta, bool, error) {
	key, err := cacheKey(sp, goos, goarch, docker)
	if err != nil {
		return artifactMeta{}, false, err
	}
	if m, ok := s.load(key); ok {
		return m, true, nil
	}
	s.mu.Lock()
	if f, ok := s.inflight[key]; ok {
		s.mu.Unlock()
		select {
		case <-f.done:
			return f.meta, true, f.err
		case <-ctx.Done():
			return artifactMeta{}, false, ctx.Err()
		}
	}
	f := &inflightBuild{done: make(chan struct{})}
	s.inflight[key] = f
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.inflight, key)
		s.mu.Unlock()
		close(f.done)
	}()
	f.meta, f.err = s.build(ctx, key, sp, goos, goarch, docker)
	return f.meta, false, f.err
}

func (s *artifacts) build(ctx context.Context, key string, sp *spec.Spec, goos, goarch string, docker bool) (artifactMeta, error) {
	build, name := builder.Build, builder.Filename(sp, goos, goarch)
	if docker {
		build, name = builder.Bundle, builder.BundleFilename(sp, goos, goarch)
	}
	tmp, err := build(ctx, sp, goos, goarch)
	if err != nil {
		return artifactMeta{}, err
	}
	defer os.Remove(tmp)

	binPath, metaPath := s.paths(key)
	if err := copyFile(tmp, binPath+".tmp"); err != nil {
		return artifactMeta{}, err
	}
	f, err := os.Open(binPath + ".tmp")
	if err != nil {
		return artifactMeta{}, err
	}
	h := sha256.New()
	size, err := io.Copy(h, f)
	if err == nil {
		_, err = f.Seek(0, io.SeekStart)
	}
	var sig string
	if err == nil {
		sig, err = s.signer.Sign(f, name, time.Now())
	}
	f.Close()
	if err != nil {
		return artifactMeta{}, err
	}
	m := artifactMeta{
		Key: key, Filename: name, Sha256: hex.EncodeToString(h.Sum(nil)), Size: size,
		Signature: sig, Target: goos + "/" + goarch, Docker: docker, CreatedAt: time.Now().UTC(),
	}
	mb, _ := json.MarshalIndent(m, "", "  ")
	// Binary first, metadata last: a key is only "cached" once both exist.
	if err := os.Rename(binPath+".tmp", binPath); err != nil {
		return artifactMeta{}, err
	}
	if err := os.WriteFile(metaPath+".tmp", mb, 0o600); err != nil {
		return artifactMeta{}, err
	}
	return m, os.Rename(metaPath+".tmp", metaPath)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// link mints a download path valid for linkTTL.
func (s *artifacts) link(m artifactMeta, now time.Time) (string, string, time.Time) {
	exp := now.Add(linkTTL)
	payload := m.Key + "." + strconv.FormatInt(exp.Unix(), 10)
	mac := hmac.New(sha256.New, s.linkKey)
	mac.Write([]byte(payload))
	tok := payload + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	base := "/dl/" + tok + "/" + m.Filename
	return base, base + ".minisig", exp
}

// checkLink validates a download token and returns the artifact key.
func (s *artifacts) checkLink(tok string, now time.Time) (string, bool) {
	parts := strings.Split(tok, ".")
	if len(parts) != 3 || !artifactKeyRe.MatchString(parts[0]) {
		return "", false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || now.Unix() > exp {
		return "", false
	}
	mac := hmac.New(sha256.New, s.linkKey)
	mac.Write([]byte(parts[0] + "." + parts[1]))
	want := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return parts[0], hmac.Equal([]byte(want), []byte(parts[2]))
}

type artifactResponse struct {
	artifactMeta
	Cached       bool      `json:"cached"`
	BuildMs      int64     `json:"buildMs"`
	DownloadURL  string    `json:"downloadUrl"`
	SignatureURL string    `json:"signatureUrl"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

func (s *artifacts) respond(w http.ResponseWriter, m artifactMeta, cached bool, took time.Duration) {
	dl, sig, exp := s.link(m, time.Now())
	writeJSON(w, 200, artifactResponse{artifactMeta: m, Cached: cached, BuildMs: took.Milliseconds(), DownloadURL: dl, SignatureURL: sig, ExpiresAt: exp})
}

// handleCreate: POST /internal/artifacts {spec, os, arch, docker}.
func (s *artifacts) handleCreate(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		errJSON(w, 404, "not found")
		return
	}
	var b specBody
	if err := json.NewDecoder(io.LimitReader(r.Body, internalBody)).Decode(&b); err != nil || len(b.Spec) == 0 {
		errJSON(w, 400, "invalid request body")
		return
	}
	sp, err := spec.Parse(b.Spec)
	if err != nil {
		writeJSON(w, 400, map[string]any{"error": err.Error(), "errors": []string{err.Error()}})
		return
	}
	if errs := sp.Validate(); len(errs) > 0 {
		writeJSON(w, 400, map[string]any{"error": "spec is invalid", "errors": errs})
		return
	}
	if b.OS == "" || b.Arch == "" || !builder.SupportedTarget(b.OS, b.Arch) {
		errJSON(w, 400, "unsupported target")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	start := time.Now()
	m, cached, err := s.get(ctx, sp, b.OS, b.Arch, b.Docker)
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	s.respond(w, m, cached, time.Since(start))
}

// handleLink: POST /internal/artifacts/{key}/link mints a fresh download link.
func (s *artifacts) handleLink(w http.ResponseWriter, r *http.Request) {
	if !s.authorized(r) {
		errJSON(w, 404, "not found")
		return
	}
	key := r.PathValue("key")
	m, ok := s.load(key)
	if !artifactKeyRe.MatchString(key) || !ok {
		errJSON(w, 410, "artifact expired; build it again")
		return
	}
	s.respond(w, m, true, 0)
}

// handleDownload: GET /dl/{token}/{file}, where file is the artifact's name
// or its name plus ".minisig".
func (s *artifacts) handleDownload(w http.ResponseWriter, r *http.Request) {
	key, ok := s.checkLink(r.PathValue("token"), time.Now())
	if !ok {
		http.Error(w, "This download link is invalid or has expired. Get a new one from the harness page.", http.StatusGone)
		return
	}
	m, found := s.load(key)
	if !found {
		http.Error(w, "This build is no longer available. Build the version again.", http.StatusGone)
		return
	}
	file := r.PathValue("file")
	w.Header().Set("Cache-Control", "private, no-store")
	switch file {
	case m.Filename:
		binPath, _ := s.paths(key)
		f, err := os.Open(binPath)
		if err != nil {
			http.Error(w, "This build is no longer available.", http.StatusGone)
			return
		}
		defer f.Close()
		now := time.Now()
		_ = os.Chtimes(binPath, now, now) // keep recently used artifacts
		ctype := "application/octet-stream"
		if m.Docker {
			ctype = "application/zip"
		}
		w.Header().Set("Content-Type", ctype)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, m.Filename))
		w.Header().Set("X-Content-Sha256", m.Sha256)
		http.ServeContent(w, r, "", m.CreatedAt, f)
	case m.Filename + ".minisig":
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.minisig"`, m.Filename))
		_, _ = io.WriteString(w, m.Signature)
	default:
		http.NotFound(w, r)
	}
}

// handlePublicKey: GET /signing-key.pub, the minisign public key.
func (s *artifacts) handlePublicKey(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_, _ = io.WriteString(w, s.signer.PublicKeyFile())
}

// prune removes artifacts unused (not built or downloaded) for artifactTTL.
func (s *artifacts) prune(now time.Time) int {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return 0
	}
	removed := 0
	for _, e := range entries {
		key, ok := strings.CutSuffix(e.Name(), ".bin")
		if !ok || !artifactKeyRe.MatchString(key) {
			continue
		}
		info, err := e.Info()
		if err != nil || now.Sub(info.ModTime()) < artifactTTL {
			continue
		}
		// Metadata first: without it the key no longer counts as cached.
		binPath, metaPath := s.paths(key)
		if err := os.Remove(metaPath); err == nil || errors.Is(err, os.ErrNotExist) {
			_ = os.Remove(binPath)
			removed++
		}
	}
	return removed
}
