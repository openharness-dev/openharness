package main

import (
	"errors"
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
	// A first build for a target can outlast the server's default write timeout.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(7 * time.Minute))

	v, err := s.harnesses.GetVersion(r.Context(), orgID, id, n)
	if err != nil {
		s.storeError(w, r, "get version", err)
		return
	}
	art, err := s.builds.Build(r.Context(), v.Spec, body.OS, body.Arch, body.Docker)
	var bad badRequest
	switch {
	case errors.As(err, &bad):
		writeError(w, http.StatusBadRequest, "bad_request", string(bad))
		return
	case err != nil:
		s.storeError(w, r, "build version", err)
		return
	}
	rec, err := s.harnesses.RecordBuild(r.Context(), orgID, id, actor(r), n, body.OS, body.Arch, body.Docker, art)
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
