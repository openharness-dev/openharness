package main

import (
	"net/http"
	"regexp"
	"strconv"
)

var idPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// me returns the caller and the orgs they belong to.
func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	c := claimsFrom(r.Context())
	orgs, err := s.store.Memberships(r.Context(), c.Subject)
	if err != nil {
		s.internalError(w, r, "list memberships", err)
		return
	}
	if orgs == nil {
		orgs = []Membership{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{"id": c.Subject, "email": c.Email, "emailVerified": c.EmailVerified},
		"orgs": orgs,
	})
}

// orgAccess resolves {orgId} and checks the caller may perform action there.
// A non-member gets 404, not 403, so org ids cannot be probed.
func (s *Server) orgAccess(w http.ResponseWriter, r *http.Request, action Action) (string, bool) {
	orgID := r.PathValue("orgId")
	if !idPattern.MatchString(orgID) {
		writeError(w, http.StatusNotFound, "not_found", "no such organization")
		return "", false
	}
	role, err := s.store.RoleOf(r.Context(), orgID, claimsFrom(r.Context()).Subject)
	if err != nil {
		s.internalError(w, r, "look up role", err)
		return "", false
	}
	if role == "" {
		writeError(w, http.StatusNotFound, "not_found", "no such organization")
		return "", false
	}
	if !authorize(role, action) {
		writeError(w, http.StatusForbidden, "forbidden", "your role does not allow this")
		return "", false
	}
	return orgID, true
}

// auditEvents pages through an org's audit log, newest first.
func (s *Server) auditEvents(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, AuditRead)
	if !ok {
		return
	}
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 200 {
			writeError(w, http.StatusBadRequest, "bad_request", "limit must be 1-200")
			return
		}
		limit = n
	}
	before := r.URL.Query().Get("before")
	if before != "" && !idPattern.MatchString(before) {
		writeError(w, http.StatusBadRequest, "bad_request", "before must be an event id")
		return
	}
	events, err := s.store.AuditEvents(r.Context(), orgID, before, limit+1)
	if err != nil {
		s.internalError(w, r, "list audit events", err)
		return
	}
	var next any
	if len(events) > limit {
		events = events[:limit]
		next = events[limit-1].ID
	}
	if events == nil {
		events = []AuditEvent{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": events, "next": next})
}

// internalError logs the detail and returns a generic 500.
func (s *Server) internalError(w http.ResponseWriter, r *http.Request, what string, err error) {
	s.log.Error(what, "err", err, "requestId", w.Header().Get("X-Request-Id"), "path", r.URL.Path)
	writeError(w, http.StatusInternalServerError, "internal", "something went wrong")
}
