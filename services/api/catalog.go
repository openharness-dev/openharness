package main

import (
	"encoding/json"
	"net/http"

	"openharness/spec"
)

// catalog is what the editor needs to render: the components in order, the
// built-in tools, hook events, presets and the default spec.
func (s *Server) catalog(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"components":   spec.Components,
		"builtinTools": spec.BuiltinTools,
		"hookEvents":   spec.HookEvents,
		"presets":      spec.Presets(),
		"defaults":     spec.Default(),
	})
}

// validate runs spec.Parse and spec.Validate: the same checks that gate
// saving a version, so the editor can show problems as you type.
func (s *Server) validateSpec(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Spec json.RawMessage `json:"spec"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !jsonObject(body.Spec) {
		writeError(w, http.StatusBadRequest, "bad_request", "spec must be a JSON object of at most 256 KB")
		return
	}
	_, _, problems, err := canonicalize(body.Spec)
	if err != nil {
		s.internalError(w, r, "validate spec", err)
		return
	}
	if problems == nil {
		problems = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"errors": problems})
}
