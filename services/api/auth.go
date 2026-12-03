package main

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Tokens come from the web app (Better Auth's JWT plugin): EdDSA (Ed25519)
// compact JWS, 5-minute lifetime, issuer = the site URL, audience =
// "openharness-api". The public keys are fetched from the web app's JWKS
// endpoint over the private network and cached.

const (
	tokenAudience = "openharness-api"
	clockLeeway   = 30 * time.Second
	maxTokenLife  = 10 * time.Minute
	jwksTTL       = 10 * time.Minute
	// An unknown key id triggers a refetch at most this often, so forged
	// tokens with random kids cannot hammer the web app.
	jwksMinRefetch = 30 * time.Second
)

// Claims are the verified contents of an access token.
type Claims struct {
	Subject       string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
}

var errUnauthenticated = errors.New("unauthenticated")

// Verifier checks access tokens against the web app's published keys.
type Verifier struct {
	jwksURL string
	issuer  string
	client  *http.Client
	now     func() time.Time

	mu          sync.Mutex
	keys        map[string]ed25519.PublicKey
	fetchedAt   time.Time
	lastAttempt time.Time
}

func NewVerifier(jwksURL, issuer string) *Verifier {
	return &Verifier{
		jwksURL: jwksURL,
		issuer:  strings.TrimRight(issuer, "/"),
		client: &http.Client{
			Timeout: 5 * time.Second,
			// Keys come from the configured URL only, never from wherever a
			// redirect points.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		now: time.Now,
	}
}

type jwsHeader struct {
	Alg string `json:"alg"`
	Kid string `json:"kid"`
}

type jwtPayload struct {
	Claims
	Issuer   string          `json:"iss"`
	Audience json.RawMessage `json:"aud"`
	Expiry   *float64        `json:"exp"`
	IssuedAt *float64        `json:"iat"`
	NotYet   *float64        `json:"nbf"`
}

func b64(s string) ([]byte, error) { return base64.RawURLEncoding.DecodeString(s) }

// Verify returns the token's claims, or errUnauthenticated (wrapped with the
// reason, for logs only) if anything about it is wrong.
func (v *Verifier) Verify(ctx context.Context, token string) (Claims, error) {
	fail := func(reason string) (Claims, error) { return Claims{}, fmt.Errorf("%w: %s", errUnauthenticated, reason) }

	parts := strings.Split(token, ".")
	if len(parts) != 3 || len(token) > 8192 {
		return fail("malformed token")
	}
	rawHeader, err := b64(parts[0])
	if err != nil {
		return fail("bad header encoding")
	}
	var h jwsHeader
	if err := json.Unmarshal(rawHeader, &h); err != nil {
		return fail("bad header")
	}
	// Only EdDSA: never "none", never an HMAC algorithm keyed with a public key.
	if h.Alg != "EdDSA" || h.Kid == "" {
		return fail("unexpected algorithm or missing key id")
	}
	sig, err := b64(parts[2])
	if err != nil || len(sig) != ed25519.SignatureSize {
		return fail("bad signature encoding")
	}
	key, err := v.key(ctx, h.Kid)
	if err != nil {
		return Claims{}, err
	}
	if !ed25519.Verify(key, []byte(parts[0]+"."+parts[1]), sig) {
		return fail("bad signature")
	}

	rawPayload, err := b64(parts[1])
	if err != nil {
		return fail("bad payload encoding")
	}
	var p jwtPayload
	if err := json.Unmarshal(rawPayload, &p); err != nil {
		return fail("bad payload")
	}
	now := v.now()
	switch {
	case p.Issuer != v.issuer:
		return fail("wrong issuer")
	case !hasAudience(p.Audience, tokenAudience):
		return fail("wrong audience")
	case p.Subject == "":
		return fail("no subject")
	case p.Expiry == nil || p.IssuedAt == nil:
		return fail("missing exp or iat")
	}
	exp := time.Unix(int64(*p.Expiry), 0)
	iat := time.Unix(int64(*p.IssuedAt), 0)
	switch {
	case now.After(exp.Add(clockLeeway)):
		return fail("expired")
	case iat.After(now.Add(clockLeeway)):
		return fail("issued in the future")
	case exp.Sub(iat) > maxTokenLife:
		return fail("lifetime too long")
	case p.NotYet != nil && time.Unix(int64(*p.NotYet), 0).After(now.Add(clockLeeway)):
		return fail("not valid yet")
	}
	return p.Claims, nil
}

func hasAudience(raw json.RawMessage, want string) bool {
	var one string
	if json.Unmarshal(raw, &one) == nil {
		return one == want
	}
	var many []string
	if json.Unmarshal(raw, &many) == nil {
		for _, a := range many {
			if a == want {
				return true
			}
		}
	}
	return false
}

// key returns the public key for kid, refreshing the cached set when it is
// stale or does not have that kid (rate-limited).
func (v *Verifier) key(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	now := v.now()
	k, ok := v.keys[kid]
	fresh := now.Sub(v.fetchedAt) < jwksTTL
	if ok && fresh {
		return k, nil
	}
	// Refetch when the set is stale or lacks this kid, but at most once per
	// jwksMinRefetch; meanwhile a stale cached key keeps working.
	if now.Sub(v.lastAttempt) >= jwksMinRefetch {
		v.lastAttempt = now
		keys, err := v.fetch(ctx)
		if err == nil {
			v.keys, v.fetchedAt = keys, now
		} else if v.keys == nil {
			return nil, fmt.Errorf("fetch signing keys: %w", err)
		}
	}
	if k, ok := v.keys[kid]; ok {
		return k, nil
	}
	return nil, fmt.Errorf("%w: unknown key id", errUnauthenticated)
}

func (v *Verifier) fetch(ctx context.Context) (map[string]ed25519.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("jwks: HTTP %d", resp.StatusCode)
	}
	var set struct {
		Keys []struct {
			Kty string `json:"kty"`
			Crv string `json:"crv"`
			X   string `json:"x"`
			Kid string `json:"kid"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&set); err != nil {
		return nil, fmt.Errorf("jwks: %w", err)
	}
	keys := map[string]ed25519.PublicKey{}
	for _, k := range set.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" || k.Kid == "" {
			continue
		}
		x, err := b64(k.X)
		if err != nil || len(x) != ed25519.PublicKeySize {
			continue
		}
		keys[k.Kid] = ed25519.PublicKey(x)
	}
	return keys, nil
}

type claimsKey struct{}

// requireAuth rejects requests without a valid bearer token and puts the
// claims in the request context.
func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.verifier == nil || s.store == nil {
			writeError(w, http.StatusServiceUnavailable, "unavailable", "authentication is not configured")
			return
		}
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || token == "" {
			w.Header().Set("WWW-Authenticate", `Bearer realm="openharness"`)
			writeError(w, http.StatusUnauthorized, "unauthenticated", "missing bearer token")
			return
		}
		claims, err := s.verifier.Verify(r.Context(), token)
		if err != nil {
			if errors.Is(err, errUnauthenticated) {
				s.log.Info("rejected token", "reason", err.Error(), "requestId", w.Header().Get("X-Request-Id"))
				w.Header().Set("WWW-Authenticate", `Bearer realm="openharness", error="invalid_token"`)
				writeError(w, http.StatusUnauthorized, "unauthenticated", "invalid or expired token")
				return
			}
			s.log.Error("token verification unavailable", "err", err)
			writeError(w, http.StatusServiceUnavailable, "unavailable", "cannot verify tokens right now")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), claimsKey{}, claims)))
	}
}

func claimsFrom(ctx context.Context) Claims {
	c, _ := ctx.Value(claimsKey{}).(Claims)
	return c
}
