package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// ------------------------------------------------------------------ DNS

// DNS points a deployment's hostname at its instance.
type DNS interface {
	Upsert(ctx context.Context, name, ip string) error
	Delete(ctx context.Context, name string) error
}

// cloudflareDNS manages A records in one zone with a token scoped to
// Zone.DNS:Edit for that zone. Records are DNS-only (not proxied) so the
// instance's Caddy can get its own Let's Encrypt certificate.
type cloudflareDNS struct {
	token, zoneID string
	base          string
	client        *http.Client
}

func newCloudflareDNS(token, zoneID string) *cloudflareDNS {
	return &cloudflareDNS{token: token, zoneID: zoneID, base: "https://api.cloudflare.com/client/v4", client: &http.Client{Timeout: 20 * time.Second}}
}

type cfRecord struct {
	ID      string `json:"id,omitempty"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Content string `json:"content"`
	TTL     int    `json:"ttl"`
	Proxied bool   `json:"proxied"`
	Comment string `json:"comment,omitempty"`
}

func (c *cloudflareDNS) do(ctx context.Context, method, path string, body any, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := c.client.Do(req)
	if err != nil {
		return fmt.Errorf("cloudflare: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	var env struct {
		Success bool                       `json:"success"`
		Errors  []struct{ Message string } `json:"errors"`
		Result  json.RawMessage            `json:"result"`
	}
	_ = json.Unmarshal(raw, &env)
	if !env.Success {
		msg := fmt.Sprintf("HTTP %d", res.StatusCode)
		if len(env.Errors) > 0 {
			msg = env.Errors[0].Message
		}
		return errors.New("cloudflare: " + msg)
	}
	if out != nil {
		return json.Unmarshal(env.Result, out)
	}
	return nil
}

func (c *cloudflareDNS) find(ctx context.Context, name string) ([]cfRecord, error) {
	var recs []cfRecord
	err := c.do(ctx, http.MethodGet, "/zones/"+c.zoneID+"/dns_records?type=A&name="+url.QueryEscape(name), nil, &recs)
	return recs, err
}

func (c *cloudflareDNS) Upsert(ctx context.Context, name, ip string) error {
	recs, err := c.find(ctx, name)
	if err != nil {
		return err
	}
	rec := cfRecord{Type: "A", Name: name, Content: ip, TTL: 60, Proxied: false, Comment: "OpenHarness deployment"}
	if len(recs) > 0 {
		return c.do(ctx, http.MethodPut, "/zones/"+c.zoneID+"/dns_records/"+recs[0].ID, rec, nil)
	}
	return c.do(ctx, http.MethodPost, "/zones/"+c.zoneID+"/dns_records", rec, nil)
}

func (c *cloudflareDNS) Delete(ctx context.Context, name string) error {
	recs, err := c.find(ctx, name)
	if err != nil {
		return err
	}
	for _, r := range recs {
		if err := c.do(ctx, http.MethodDelete, "/zones/"+c.zoneID+"/dns_records/"+r.ID, nil, nil); err != nil {
			return err
		}
	}
	return nil
}

// ------------------------------------------------------------------ builder

// Builder builds a signed, cached agent binary for a spec and target.
type Builder interface {
	Build(ctx context.Context, spec json.RawMessage, arch string) (downloadPath, sha256 string, err error)
}

type httpBuilder struct {
	base, token string
	client      *http.Client
}

func (b *httpBuilder) Build(ctx context.Context, spec json.RawMessage, arch string) (string, string, error) {
	body, _ := json.Marshal(map[string]any{"spec": spec, "os": "linux", "arch": arch, "docker": false})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(b.base, "/")+"/internal/artifacts", bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Authorization", "Bearer "+b.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := b.client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("build service: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != 200 {
		return "", "", fmt.Errorf("build service: HTTP %d: %.300s", res.StatusCode, raw)
	}
	var a struct {
		Sha256      string `json:"sha256"`
		DownloadURL string `json:"downloadUrl"`
	}
	if err := json.Unmarshal(raw, &a); err != nil || a.DownloadURL == "" {
		return "", "", errors.New("build service: unexpected response")
	}
	return a.DownloadURL, a.Sha256, nil
}

// ------------------------------------------------------------------ tokens

// Minter gets a 5-minute web identity token for a connection from the API,
// which holds the OIDC signing key.
type Minter interface {
	Mint(ctx context.Context, subject string) (string, error)
}

type apiMinter struct {
	base, token string
	client      *http.Client
}

func (m *apiMinter) Mint(ctx context.Context, subject string) (string, error) {
	body, _ := json.Marshal(map[string]string{"subject": subject})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(m.base, "/")+"/internal/oidc-token", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+m.token)
	req.Header.Set("Content-Type", "application/json")
	res, err := m.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("token service: %w", err)
	}
	defer res.Body.Close()
	var out struct {
		Token string `json:"token"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&out) != nil || out.Token == "" {
		return "", fmt.Errorf("token service: HTTP %d (is WORKER_INTERNAL_TOKEN the same on api and worker?)", res.StatusCode)
	}
	return out.Token, nil
}
