package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"openharness/spec"
)

const maxSpecBytes = 256 << 10

var environments = map[string]bool{"dev": true, "staging": true, "production": true}

// canonicalize layers a spec over the defaults (spec.Parse), validates it,
// and returns its canonical JSON (struct field order) and SHA-256.
func canonicalize(raw []byte) ([]byte, string, []string, error) {
	s, err := spec.Parse(raw)
	if err != nil {
		return nil, "", []string{err.Error()}, nil
	}
	if problems := s.Validate(); len(problems) > 0 {
		return nil, "", problems, nil
	}
	canonical, err := json.Marshal(s)
	if err != nil {
		return nil, "", nil, err
	}
	sum := sha256.Sum256(canonical)
	return canonical, hex.EncodeToString(sum[:]), nil, nil
}

// actor builds the audit actor. The client IP and user agent come from the
// web app (the only caller; the API has no public route), which reads them
// from the browser's request.
func actor(r *http.Request) Actor {
	clip := func(s string, n int) string {
		if len(s) > n {
			return s[:n]
		}
		return s
	}
	return Actor{
		UserID:    claimsFrom(r.Context()).Subject,
		IP:        clip(r.Header.Get("X-Client-Ip"), 64),
		UserAgent: clip(r.Header.Get("X-Client-User-Agent"), 300),
	}
}

func cleanName(s string) (string, bool) {
	s = strings.TrimSpace(s)
	if s == "" || utf8.RuneCountInString(s) > 64 {
		return "", false
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return "", false
		}
	}
	return s, true
}

func cleanDescription(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, utf8.RuneCountInString(s) <= 280
}

// jsonObject checks raw is a JSON object of at most maxSpecBytes.
func jsonObject(raw json.RawMessage) bool {
	if len(raw) == 0 || len(raw) > maxSpecBytes {
		return false
	}
	var m map[string]json.RawMessage
	return json.Unmarshal(raw, &m) == nil
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request", "invalid JSON body")
		return false
	}
	return true
}

// harnessAccess resolves {orgId} and {id} and checks the role allows action.
func (s *Server) harnessAccess(w http.ResponseWriter, r *http.Request, action Action) (orgID, id string, ok bool) {
	orgID, ok = s.orgAccess(w, r, action)
	if !ok {
		return "", "", false
	}
	id = r.PathValue("id")
	if !idPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "not_found", "no such harness")
		return "", "", false
	}
	return orgID, id, true
}

// storeError maps store errors to responses; it reports whether it wrote one.
func (s *Server) storeError(w http.ResponseWriter, r *http.Request, what string, err error) {
	var conflict draftConflict
	var invalid invalidSpec
	switch {
	case errors.Is(err, errNotFound):
		writeError(w, http.StatusNotFound, "not_found", "no such harness or version")
	case errors.Is(err, errNameTaken):
		writeError(w, http.StatusConflict, "name_taken", "another harness in this organization has that name")
	case errors.Is(err, errUnchanged):
		writeError(w, http.StatusConflict, "unchanged", "the draft is the same as the latest version")
	case errors.As(err, &conflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": map[string]any{
			"code": "draft_conflict", "message": "someone else saved this draft since you loaded it", "current": conflict}})
	case errors.As(err, &invalid):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": map[string]any{
			"code": "invalid_spec", "message": "the draft has problems to fix before it can be a version", "problems": invalid.Problems}})
	default:
		s.internalError(w, r, what, err)
	}
}

func (s *Server) listHarnesses(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, HarnessRead)
	if !ok {
		return
	}
	list, err := s.harnesses.ListHarnesses(r.Context(), orgID)
	if err != nil {
		s.storeError(w, r, "list harnesses", err)
		return
	}
	if list == nil {
		list = []HarnessSummary{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"harnesses": list})
}

func (s *Server) createHarness(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	var body struct {
		Name        string          `json:"name"`
		Description string          `json:"description"`
		Preset      string          `json:"preset"`
		Spec        json.RawMessage `json:"spec"`
	}
	if !decode(w, r, &body) {
		return
	}
	name, ok := cleanName(body.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_request", "name must be 1-64 characters")
		return
	}
	desc, ok := cleanDescription(body.Description)
	if !ok {
		writeError(w, http.StatusBadRequest, "bad_request", "description must be at most 280 characters")
		return
	}
	var draft []byte
	switch {
	case len(body.Spec) > 0:
		if !jsonObject(body.Spec) {
			writeError(w, http.StatusBadRequest, "bad_request", "spec must be a JSON object of at most 256 KB")
			return
		}
		draft = body.Spec
	case body.Preset != "":
		for _, p := range spec.Presets() {
			if p.ID == body.Preset {
				draft, _ = json.Marshal(p.Spec)
			}
		}
		if draft == nil {
			writeError(w, http.StatusBadRequest, "bad_request", "unknown preset")
			return
		}
	default:
		draft, _ = json.Marshal(spec.Default())
	}
	h, err := s.harnesses.CreateHarness(r.Context(), orgID, actor(r), name, desc, draft)
	if err != nil {
		s.storeError(w, r, "create harness", err)
		return
	}
	writeJSON(w, http.StatusCreated, h)
}

func (s *Server) getHarness(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessRead)
	if !ok {
		return
	}
	d, err := s.harnesses.GetHarness(r.Context(), orgID, id)
	if err != nil {
		s.storeError(w, r, "get harness", err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

func (s *Server) updateHarness(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	var body struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if !decode(w, r, &body) {
		return
	}
	if body.Name != nil {
		n, ok := cleanName(*body.Name)
		if !ok {
			writeError(w, http.StatusBadRequest, "bad_request", "name must be 1-64 characters")
			return
		}
		body.Name = &n
	}
	if body.Description != nil {
		d, ok := cleanDescription(*body.Description)
		if !ok {
			writeError(w, http.StatusBadRequest, "bad_request", "description must be at most 280 characters")
			return
		}
		body.Description = &d
	}
	if err := s.harnesses.UpdateHarness(r.Context(), orgID, id, actor(r), body.Name, body.Description); err != nil {
		s.storeError(w, r, "update harness", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deleteHarness(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	if err := s.harnesses.DeleteHarness(r.Context(), orgID, id, actor(r)); err != nil {
		s.storeError(w, r, "delete harness", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) saveDraft(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	var body struct {
		Spec     json.RawMessage `json:"spec"`
		Revision int             `json:"revision"`
		Force    bool            `json:"force"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !jsonObject(body.Spec) {
		writeError(w, http.StatusBadRequest, "bad_request", "spec must be a JSON object of at most 256 KB")
		return
	}
	h, err := s.harnesses.SaveDraft(r.Context(), orgID, id, actor(r), body.Spec, body.Revision, body.Force)
	if err != nil {
		s.storeError(w, r, "save draft", err)
		return
	}
	writeJSON(w, http.StatusOK, h)
}

func (s *Server) createVersion(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if !decode(w, r, &body) {
		return
	}
	msg := strings.TrimSpace(body.Message)
	if utf8.RuneCountInString(msg) > 500 {
		writeError(w, http.StatusBadRequest, "bad_request", "message must be at most 500 characters")
		return
	}
	v, err := s.harnesses.CreateVersion(r.Context(), orgID, id, actor(r), msg, canonicalize)
	if err != nil {
		s.storeError(w, r, "create version", err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

func versionNumber(w http.ResponseWriter, r *http.Request) (int, bool) {
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil || n < 1 || n > 1_000_000 {
		writeError(w, http.StatusNotFound, "not_found", "no such version")
		return 0, false
	}
	return n, true
}

func (s *Server) getVersion(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessRead)
	if !ok {
		return
	}
	n, ok := versionNumber(w, r)
	if !ok {
		return
	}
	v, err := s.harnesses.GetVersion(r.Context(), orgID, id, n)
	if err != nil {
		s.storeError(w, r, "get version", err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) restoreVersion(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.harnessAccess(w, r, HarnessWrite)
	if !ok {
		return
	}
	n, ok := versionNumber(w, r)
	if !ok {
		return
	}
	h, err := s.harnesses.RestoreVersion(r.Context(), orgID, id, actor(r), n)
	if err != nil {
		s.storeError(w, r, "restore version", err)
		return
	}
	writeJSON(w, http.StatusOK, h)
}

// setEnvironment points dev, staging or production at a version. Production
// needs the deployProduction permission (owners and admins); approval flows
// for developers arrive with deployments.
func (s *Server) setEnvironment(w http.ResponseWriter, r *http.Request) {
	env := r.PathValue("env")
	if !environments[env] {
		writeError(w, http.StatusNotFound, "not_found", "environments are dev, staging and production")
		return
	}
	action := HarnessWrite
	if env == "production" {
		action = DeploymentProd
	}
	orgID, id, ok := s.harnessAccess(w, r, action)
	if !ok {
		return
	}
	var body struct {
		Version int `json:"version"`
	}
	if !decode(w, r, &body) {
		return
	}
	if body.Version < 1 {
		writeError(w, http.StatusBadRequest, "bad_request", "version must be a version number")
		return
	}
	if err := s.harnesses.SetEnvironment(r.Context(), orgID, id, actor(r), env, body.Version); err != nil {
		s.storeError(w, r, "set environment", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
