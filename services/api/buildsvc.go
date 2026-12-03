package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// The build service is the Go builder (cmd/openharness). The API asks it
// for signed, cached builds over the private network with a shared token.

var errArtifactGone = errors.New("artifact no longer cached")

type Artifact struct {
	Key          string    `json:"key"`
	Filename     string    `json:"filename"`
	Sha256       string    `json:"sha256"`
	Size         int64     `json:"size"`
	Signature    string    `json:"signature"`
	Cached       bool      `json:"cached"`
	BuildMs      int64     `json:"buildMs"`
	DownloadURL  string    `json:"downloadUrl"`
	SignatureURL string    `json:"signatureUrl"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

type BuildService interface {
	Build(ctx context.Context, spec json.RawMessage, goos, goarch string, docker bool) (Artifact, error)
	Link(ctx context.Context, key string) (Artifact, error)
}

type httpBuildService struct {
	base   string
	token  string
	client *http.Client
}

func NewBuildService(base, token string) BuildService {
	return &httpBuildService{
		base:  strings.TrimRight(base, "/"),
		token: token,
		// First builds of a target can take a while; docker bundles build three binaries.
		client: &http.Client{Timeout: 6 * time.Minute},
	}
}

func (b *httpBuildService) post(ctx context.Context, path string, body any) (Artifact, error) {
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return Artifact{}, err
		}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.base+path, &buf)
	if err != nil {
		return Artifact{}, err
	}
	req.Header.Set("Authorization", "Bearer "+b.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := b.client.Do(req)
	if err != nil {
		return Artifact{}, fmt.Errorf("build service: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	switch {
	case res.StatusCode == http.StatusOK:
		var a Artifact
		return a, json.Unmarshal(raw, &a)
	case res.StatusCode == http.StatusGone:
		return Artifact{}, errArtifactGone
	case res.StatusCode == http.StatusBadRequest:
		var e struct {
			Error  string   `json:"error"`
			Errors []string `json:"errors"`
		}
		_ = json.Unmarshal(raw, &e)
		if len(e.Errors) > 0 {
			return Artifact{}, invalidSpec{Problems: e.Errors}
		}
		return Artifact{}, badRequest(e.Error)
	default:
		return Artifact{}, fmt.Errorf("build service: HTTP %d: %.300s", res.StatusCode, raw)
	}
}

type badRequest string

func (e badRequest) Error() string { return string(e) }

func (b *httpBuildService) Build(ctx context.Context, spec json.RawMessage, goos, goarch string, docker bool) (Artifact, error) {
	return b.post(ctx, "/internal/artifacts", map[string]any{"spec": spec, "os": goos, "arch": goarch, "docker": docker})
}

func (b *httpBuildService) Link(ctx context.Context, key string) (Artifact, error) {
	return b.post(ctx, "/internal/artifacts/"+key+"/link", nil)
}
