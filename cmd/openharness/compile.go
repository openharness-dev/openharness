package main

// The compiler role runs inside edge/builder's containers on Cloudflare: it
// compiles a spec for a target and returns the raw binary. The builder that
// asked (builder/remote.go) hashes, signs, caches and serves it, so this
// role holds no keys and the container needs no network. Only the Worker in
// front can reach it, and it has already checked the shared secret.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"time"

	"openharness/builder"
	"openharness/spec"
)

func (a *app) compile(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Spec json.RawMessage `json:"spec"`
		OS   string          `json:"os"`
		Arch string          `json:"arch"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, internalBody)).Decode(&b); err != nil || len(b.Spec) == 0 {
		errJSON(w, 400, "invalid request body")
		return
	}
	sp, err := spec.Parse(b.Spec)
	if err != nil {
		errJSON(w, 400, err.Error())
		return
	}
	if errs := sp.Validate(); len(errs) > 0 {
		errJSON(w, 400, fmt.Sprintf("spec is invalid: %v", errs))
		return
	}
	if !builder.SupportedTarget(b.OS, b.Arch) {
		errJSON(w, 400, "unsupported target")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), buildLimit)
	defer cancel()
	start := time.Now()
	path, err := builder.Build(ctx, sp, b.OS, b.Arch)
	if err != nil {
		a.log.Error("compile", "target", b.OS+"/"+b.Arch, "err", err.Error())
		errJSON(w, 500, err.Error())
		return
	}
	defer os.Remove(path)
	f, err := os.Open(path)
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	took := time.Since(start)
	a.log.Info("compiled", "target", b.OS+"/"+b.Arch, "ms", took.Milliseconds(), "bytes", info.Size())
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.Header().Set("X-Build-Ms", strconv.FormatInt(took.Milliseconds(), 10))
	_, _ = io.Copy(w, f)
}
