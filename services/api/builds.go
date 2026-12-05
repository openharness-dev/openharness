package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"time"
)

var goTarget = regexp.MustCompile(`^[a-z0-9]{1,16}$`)

// buildVersion builds (or fetches from cache) a signed binary of a saved
// version and returns a 10-minute download link.
func (s *Server) buildVersion(w http.ResponseWriter, r *http.Request) {
	if s.builds == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "version builds are not configured")
		return
	}
	orgID, id, ok := s.harnessAccess(w, r, HarnessBuild)
	if !ok {
		return
	}
	n, ok := versionNumber(w, r)
	if !ok {
		return
	}
	var body struct {
		OS     string `json:"os"`
		Arch   string `json:"arch"`
		Docker bool   `json:"docker"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !goTarget.MatchString(body.OS) || !goTarget.MatchString(body.Arch) {
		writeError(w, http.StatusBadRequest, "bad_request", "os and arch are required")
		return
	}
	if !s.downloadAllowed(w, r, orgID, id) {
		return
	}
	// A first build for a target can outlast the server's default write timeout.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(7 * time.Minute))

	v, err := s.harnesses.GetVersion(r.Context(), orgID, id, n)
	if err != nil {
		s.storeError(w, r, "get version", err)
		return
	}
	s.finishBuild(w, r, orgID, id, n, v.Spec, body.OS, body.Arch, body.Docker)
}

// buildDraft builds the current draft (the editor's Build step): signed,
// recorded and counted like a version build.
func (s *Server) buildDraft(w http.ResponseWriter, r *http.Request) {
	if s.builds == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "builds are not configured")
		return
	}
	orgID, id, ok := s.harnessAccess(w, r, HarnessBuild)
	if !ok {
		return
	}
	var body struct {
		OS     string `json:"os"`
		Arch   string `json:"arch"`
		Docker bool   `json:"docker"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !goTarget.MatchString(body.OS) || !goTarget.MatchString(body.Arch) {
		writeError(w, http.StatusBadRequest, "bad_request", "os and arch are required")
		return
	}
	if !s.downloadAllowed(w, r, orgID, id) {
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(7 * time.Minute))
	h, err := s.harnesses.GetHarness(r.Context(), orgID, id)
	if err != nil {
		s.storeError(w, r, "get harness", err)
		return
	}
	s.finishBuild(w, r, orgID, id, 0, h.Draft, body.OS, body.Arch, body.Docker)
}

// downloadAllowed enforces the download quota: binaries for at most
// s.downloadLimit harnesses per org (0 = unlimited). More builds of a
// harness that already has one are always allowed.
func (s *Server) downloadAllowed(w http.ResponseWriter, r *http.Request, orgID, harnessID string) bool {
	if s.downloadLimit <= 0 {
		return true
	}
	n, err := s.harnesses.OtherDownloadedHarnesses(r.Context(), orgID, harnessID)
	if err != nil {
		s.storeError(w, r, "count downloads", err)
		return false
	}
	if n >= s.downloadLimit {
		noun := "harness"
		if s.downloadLimit != 1 {
			noun = "harnesses"
		}
		writeJSON(w, http.StatusForbidden, map[string]any{"error": map[string]any{
			"code":    "download_limit",
			"message": fmt.Sprintf("Your plan includes binary downloads for %d %s, and this organization already downloads another. Build that harness, or delete it to free its place.", s.downloadLimit, noun),
			"limit":   s.downloadLimit,
		}})
		return false
	}
	return true
}

// buildWait is how long one request waits for a build. Cloudflare cuts off
// requests that stay silent for about two minutes, and on a busy day a build
// can queue for longer, so the caller gets 202 and asks again; the build
// service keeps working on it.
var buildWait = 80 * time.Second

func (s *Server) finishBuild(w http.ResponseWriter, r *http.Request, orgID, id string, n int, spec json.RawMessage, goos, goarch string, docker bool) {
	ctx, cancel := context.WithTimeout(r.Context(), buildWait)
	defer cancel()
	art, err := s.builds.Build(ctx, spec, goos, goarch, docker)
	var bad badRequest
	switch {
	case err != nil && ctx.Err() != nil && r.Context().Err() == nil:
		writeJSON(w, http.StatusAccepted, map[string]any{"status": "building"})
		return
	case errors.As(err, &bad):
		writeError(w, http.StatusBadRequest, "bad_request", string(bad))
		return
	case err != nil:
		s.storeError(w, r, "build version", err)
		return
	}
	rec, err := s.harnesses.RecordBuild(r.Context(), orgID, id, actor(r), n, goos, goarch, docker, art)
	if err != nil {
		s.storeError(w, r, "record build", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"build": rec, "cached": art.Cached,
		"downloadUrl": art.DownloadURL, "signatureUrl": art.SignatureURL, "expiresAt": art.ExpiresAt,
	})
}

func (s *Server) listBuilds(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessRead)
	if !ok {
		return
	}
	list, err := s.harnesses.ListBuilds(r.Context(), orgID, id)
	if err != nil {
		s.storeError(w, r, "list builds", err)
		return
	}
	if list == nil {
		list = []BuildRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"builds": list})
}

// buildLink mints a fresh download link for an earlier build.
func (s *Server) buildLink(w http.ResponseWriter, r *http.Request) {
	if s.builds == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "version builds are not configured")
		return
	}
	orgID, id, ok := s.harnessAccess(w, r, HarnessBuild)
	if !ok {
		return
	}
	buildID := r.PathValue("buildId")
	if !idPattern.MatchString(buildID) {
		writeError(w, http.StatusNotFound, "not_found", "no such build")
		return
	}
	b, err := s.harnesses.GetBuild(r.Context(), orgID, id, buildID)
	if err != nil {
		s.storeError(w, r, "get build", err)
		return
	}
	art, err := s.builds.Link(r.Context(), b.key)
	if errors.Is(err, errArtifactGone) {
		writeError(w, http.StatusGone, "gone", "this build is no longer cached; build the version again")
		return
	}
	if err != nil {
		s.storeError(w, r, "link build", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"build": b, "downloadUrl": art.DownloadURL, "signatureUrl": art.SignatureURL, "expiresAt": art.ExpiresAt})
}
