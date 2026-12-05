package builder

// Remote builds. With OPENHARNESS_REMOTE_BUILD_URL set, Build sends the
// compile step to a remote compiler (edge/builder: Cloudflare Containers
// running this binary in its "compiler" role) and gets the binary back. Only
// the spec and the target leave this process: hashing, signing, caching and
// downloads stay here, so the remote side holds no keys.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"openharness/spec"
)

// ErrRemoteRejected marks a request the remote compiler refused (4xx): the
// local toolchain would refuse it too, so there is no fallback.
var ErrRemoteRejected = errors.New("remote compiler rejected the build")

// RemoteSecretHeader carries OPENHARNESS_REMOTE_BUILD_SECRET to the Worker.
const RemoteSecretHeader = "X-Build-Secret"

const maxRemoteBinary = 256 << 20

var (
	remoteSem    = make(chan struct{}, remoteConcurrency())
	remoteClient = &http.Client{Timeout: 10 * time.Minute}
)

func remoteBuildURL() string {
	return strings.TrimRight(strings.TrimSpace(os.Getenv("OPENHARNESS_REMOTE_BUILD_URL")), "/")
}

// remoteConcurrency caps parallel remote builds (env
// OPENHARNESS_REMOTE_BUILD_CONCURRENCY, default 4); they cost this server
// next to nothing, the cap only keeps a burst from flooding the remote.
func remoteConcurrency() int {
	if n, err := strconv.Atoi(os.Getenv("OPENHARNESS_REMOTE_BUILD_CONCURRENCY")); err == nil && n > 0 {
		return n
	}
	return 4
}

// CompileRequest is what the remote compiler receives.
type CompileRequest struct {
	Spec *spec.Spec `json:"spec"`
	OS   string     `json:"os"`
	Arch string     `json:"arch"`
}

func remoteBuild(ctx context.Context, base string, s *spec.Spec, goos, goarch string) (string, error) {
	body, err := json.Marshal(CompileRequest{Spec: s, OS: goos, Arch: goarch})
	if err != nil {
		return "", err
	}
	select {
	case remoteSem <- struct{}{}:
		defer func() { <-remoteSem }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/compile", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(RemoteSecretHeader, os.Getenv("OPENHARNESS_REMOTE_BUILD_SECRET"))
	start := time.Now()
	res, err := remoteClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("remote build: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 8<<10))
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(msg, &e) == nil && e.Error != "" {
			msg = []byte(e.Error)
		}
		err := fmt.Errorf("remote build: %s: %s", res.Status, strings.TrimSpace(string(msg)))
		if res.StatusCode >= 400 && res.StatusCode < 500 && res.StatusCode != http.StatusNotFound && res.StatusCode != http.StatusTooManyRequests {
			// 404 is what the Worker answers a wrong secret: a setup problem, not the spec.
			err = fmt.Errorf("%w: %v", ErrRemoteRejected, err)
		}
		return "", err
	}
	out, err := os.CreateTemp("", "openharness-bin-*")
	if err != nil {
		return "", err
	}
	n, err := io.Copy(out, io.LimitReader(res.Body, maxRemoteBinary+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err == nil && n > maxRemoteBinary {
		err = errors.New("remote build: binary too large")
	}
	if err == nil && n == 0 {
		err = errors.New("remote build: empty response")
	}
	if err != nil {
		os.Remove(out.Name())
		return "", fmt.Errorf("remote build: %w", err)
	}
	slog.Info("remote build", "target", goos+"/"+goarch, "ms", time.Since(start).Milliseconds(),
		"compile_ms", res.Header.Get("X-Build-Ms"), "bytes", n)
	return out.Name(), nil
}
