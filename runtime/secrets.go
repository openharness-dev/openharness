package runtime

// Secrets for deployed agents. A secret source holds a JSON object of
// environment-variable names to values, e.g.
//
//	{"DEEPSEEK_API_KEY": "sk-…", "HARNESS_API_KEYS": "sha256:…,sha256:…"}
//
// Its values take precedence over the process environment wherever the spec
// refers to an env var (model keys, server keys, ${VAR} in headers), so a
// deployment never needs secrets in its launch configuration. The source is
// re-read periodically, so rotated keys apply without a restart.
//
// Sources:
//
//	aws-sm:<secret ARN or name>   AWS Secrets Manager, instance-role credentials
//	file:<path>                   a JSON file (self-hosting, tests)
//
// Several sources can be given, comma-separated; later ones win. Deployed
// agents use two: the platform's (endpoint keys, heartbeat token), managed
// by OpenHarness, and the customer's own (model keys), which OpenHarness
// never writes after creating it empty.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"
)

type SecretSource struct {
	src   string
	fetch func(ctx context.Context) (string, error)

	mu     sync.RWMutex
	values map[string]string
	loaded time.Time
	err    error
}

// NewSecretSource parses one or more comma-separated source references. An
// empty reference returns nil.
func NewSecretSource(ref string) (*SecretSource, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return nil, nil
	}
	if strings.Contains(ref, ",") {
		var parts []*SecretSource
		for _, r := range strings.Split(ref, ",") {
			p, err := NewSecretSource(r)
			if err != nil {
				return nil, err
			}
			if p != nil {
				parts = append(parts, p)
			}
		}
		return &SecretSource{src: "multiple", fetch: func(ctx context.Context) (string, error) {
			merged := map[string]string{}
			for _, p := range parts {
				raw, err := p.fetch(ctx)
				if err != nil {
					return "", fmt.Errorf("%s: %w", p.src, err)
				}
				var vals map[string]string
				if err := json.Unmarshal([]byte(raw), &vals); err != nil {
					return "", fmt.Errorf("%s: secret is not a JSON object of string values", p.src)
				}
				for k, v := range vals {
					// An empty value (a placeholder the customer hasn't filled
					// in) never hides one from an earlier source or the env.
					if v != "" {
						merged[k] = v
					}
				}
			}
			b, _ := json.Marshal(merged)
			return string(b), nil
		}}, nil
	}
	kind, arg, ok := strings.Cut(ref, ":")
	if !ok || arg == "" {
		return nil, fmt.Errorf("secret source %q: want aws-sm:<arn> or file:<path>", ref)
	}
	s := &SecretSource{src: kind}
	switch kind {
	case "aws-sm":
		cs := &credentialSource{}
		s.fetch = func(ctx context.Context) (string, error) { return getSecretValue(ctx, cs, arg) }
	case "file":
		s.fetch = func(context.Context) (string, error) {
			b, err := os.ReadFile(arg)
			return string(b), err
		}
	default:
		return nil, fmt.Errorf("secret source %q: unknown kind %q (want aws-sm or file)", ref, kind)
	}
	return s, nil
}

// Load reads the source once and replaces the current values on success.
// A failed refresh keeps the last good values.
func (s *SecretSource) Load(ctx context.Context) error {
	raw, err := s.fetch(ctx)
	var vals map[string]string
	if err == nil {
		if jerr := json.Unmarshal([]byte(raw), &vals); jerr != nil {
			err = errors.New("secret is not a JSON object of string values")
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
	if err != nil {
		return fmt.Errorf("load secrets (%s): %w", s.src, err)
	}
	s.values, s.loaded = vals, time.Now()
	return nil
}

// LoadWithRetry tries for up to about a minute: on a fresh instance the
// role's credentials or the network can take a moment to appear.
func (s *SecretSource) LoadWithRetry(ctx context.Context) error {
	var err error
	for i, wait := 0, time.Second; i < 7; i, wait = i+1, wait*2 {
		if err = s.Load(ctx); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(min(wait, 15*time.Second)):
		}
	}
	return err
}

// Refresh reloads every interval until ctx ends.
func (s *SecretSource) Refresh(ctx context.Context, every time.Duration, log *Logger) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := s.Load(ctx); err != nil && log != nil {
				log.Error("secret refresh failed; keeping the last values", "err", err.Error())
			}
		}
	}
}

// Get returns a non-empty value; empty values (placeholders) count as unset.
func (s *SecretSource) Get(name string) (string, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	v, ok := s.values[name]
	return v, ok && v != ""
}

// Status reports when the secrets were last loaded and the last error.
func (s *SecretSource) Status() (loaded time.Time, err error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.loaded, s.err
}

// Install makes LookupEnv consult the source first, then the previous lookup.
func (s *SecretSource) Install() {
	prev := LookupEnv
	LookupEnv = func(name string) string {
		if v, ok := s.Get(name); ok {
			return v
		}
		return prev(name)
	}
}
