package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const testIssuer = "https://app.example.test"

type testKeys struct {
	priv  ed25519.PrivateKey
	kid   string
	srv   *httptest.Server
	hits  atomic.Int32
	extra map[string]ed25519.PublicKey
}

func newTestKeys(t *testing.T) *testKeys {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	k := &testKeys{priv: priv, kid: "kid-1", extra: map[string]ed25519.PublicKey{}}
	k.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		k.hits.Add(1)
		keys := []map[string]string{{"kty": "OKP", "crv": "Ed25519", "kid": k.kid, "alg": "EdDSA",
			"x": base64.RawURLEncoding.EncodeToString(pub)}}
		for kid, p := range k.extra {
			keys = append(keys, map[string]string{"kty": "OKP", "crv": "Ed25519", "kid": kid,
				"x": base64.RawURLEncoding.EncodeToString(p)})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": keys})
	}))
	t.Cleanup(k.srv.Close)
	return k
}

func enc(v any) string {
	b, _ := json.Marshal(v)
	return base64.RawURLEncoding.EncodeToString(b)
}

func (k *testKeys) sign(header, payload map[string]any) string {
	signing := enc(header) + "." + enc(payload)
	return signing + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(k.priv, []byte(signing)))
}

func validPayload(now time.Time) map[string]any {
	return map[string]any{
		"sub": "user-1", "email": "a@example.test", "email_verified": true,
		"iss": testIssuer, "aud": tokenAudience,
		"iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix(),
	}
}

func TestVerify(t *testing.T) {
	k := newTestKeys(t)
	now := time.Unix(1_800_000_000, 0)
	header := map[string]any{"alg": "EdDSA", "kid": k.kid, "typ": "JWT"}

	mod := func(f func(p map[string]any)) string {
		p := validPayload(now)
		f(p)
		return k.sign(header, p)
	}
	good := k.sign(header, validPayload(now))
	parts := strings.Split(good, ".")

	cases := []struct {
		name  string
		token string
		ok    bool
	}{
		{"valid", good, true},
		{"audience as array", mod(func(p map[string]any) { p["aud"] = []string{"other", tokenAudience} }), true},
		{"wrong issuer", mod(func(p map[string]any) { p["iss"] = "https://evil.test" }), false},
		{"wrong audience", mod(func(p map[string]any) { p["aud"] = "something-else" }), false},
		{"no subject", mod(func(p map[string]any) { delete(p, "sub") }), false},
		{"expired", mod(func(p map[string]any) { p["exp"] = now.Add(-time.Minute).Unix() }), false},
		{"within leeway", mod(func(p map[string]any) { p["exp"] = now.Add(-10 * time.Second).Unix() }), true},
		{"issued in future", mod(func(p map[string]any) {
			p["iat"] = now.Add(time.Hour).Unix()
			p["exp"] = now.Add(time.Hour + time.Minute).Unix()
		}), false},
		{"lifetime too long", mod(func(p map[string]any) { p["exp"] = now.Add(time.Hour).Unix() }), false},
		{"missing exp", mod(func(p map[string]any) { delete(p, "exp") }), false},
		{"not before in future", mod(func(p map[string]any) { p["nbf"] = now.Add(time.Minute).Unix() }), false},
		{"alg none", enc(map[string]any{"alg": "none", "kid": k.kid}) + "." + parts[1] + ".", false},
		{"alg HS256", k.sign(map[string]any{"alg": "HS256", "kid": k.kid}, validPayload(now)), false},
		{"missing kid", k.sign(map[string]any{"alg": "EdDSA"}, validPayload(now)), false},
		{"unknown kid", k.sign(map[string]any{"alg": "EdDSA", "kid": "nope"}, validPayload(now)), false},
		{"tampered payload", parts[0] + "." + enc(map[string]any{"sub": "admin", "iss": testIssuer, "aud": tokenAudience,
			"iat": now.Unix(), "exp": now.Add(time.Minute).Unix()}) + "." + parts[2], false},
		{"bad signature", parts[0] + "." + parts[1] + "." + base64.RawURLEncoding.EncodeToString(make([]byte, 64)), false},
		{"two parts", parts[0] + "." + parts[1], false},
		{"garbage", "not-a-token", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			v := NewVerifier(k.srv.URL, testIssuer+"/")
			v.now = func() time.Time { return now }
			claims, err := v.Verify(context.Background(), c.token)
			if c.ok {
				if err != nil {
					t.Fatalf("expected valid, got %v", err)
				}
				if claims.Subject != "user-1" || claims.Email != "a@example.test" || !claims.EmailVerified {
					t.Fatalf("claims = %+v", claims)
				}
				return
			}
			if !errors.Is(err, errUnauthenticated) {
				t.Fatalf("expected errUnauthenticated, got %v", err)
			}
		})
	}
}

func TestVerifierKeyRotationAndRefetchLimit(t *testing.T) {
	k := newTestKeys(t)
	now := time.Unix(1_800_000_000, 0)
	v := NewVerifier(k.srv.URL, testIssuer)
	v.now = func() time.Time { return now }

	if _, err := v.Verify(context.Background(), k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, validPayload(now))); err != nil {
		t.Fatal(err)
	}
	if k.hits.Load() != 1 {
		t.Fatalf("hits = %d, want 1", k.hits.Load())
	}
	// Unknown kids within the refetch window do not hit the JWKS endpoint again.
	for range 5 {
		_, _ = v.Verify(context.Background(), k.sign(map[string]any{"alg": "EdDSA", "kid": "rotated"}, validPayload(now)))
	}
	if k.hits.Load() != 1 {
		t.Fatalf("hits = %d after unknown kids, want 1", k.hits.Load())
	}
	// A rotated key is picked up once the window passes.
	pub2, priv2, _ := ed25519.GenerateKey(rand.Reader)
	k.extra["rotated"] = pub2
	now = now.Add(jwksMinRefetch + time.Second)
	signing := enc(map[string]any{"alg": "EdDSA", "kid": "rotated"}) + "." + enc(validPayload(now))
	token := signing + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(priv2, []byte(signing)))
	if _, err := v.Verify(context.Background(), token); err != nil {
		t.Fatalf("rotated key: %v", err)
	}
}

func TestVerifierJWKSDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer srv.Close()
	k := newTestKeys(t)
	v := NewVerifier(srv.URL, testIssuer)
	_, err := v.Verify(context.Background(), k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, validPayload(time.Now())))
	if err == nil || errors.Is(err, errUnauthenticated) {
		t.Fatalf("want a non-auth (unavailable) error, got %v", err)
	}
}

func TestVerifierDoesNotFollowRedirects(t *testing.T) {
	k := newTestKeys(t)
	redirector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, k.srv.URL, http.StatusPermanentRedirect)
	}))
	defer redirector.Close()
	v := NewVerifier(redirector.URL, testIssuer)
	_, err := v.Verify(context.Background(), k.sign(map[string]any{"alg": "EdDSA", "kid": k.kid}, validPayload(time.Now())))
	if err == nil {
		t.Fatal("verified with keys fetched through a redirect")
	}
	if k.hits.Load() != 0 {
		t.Fatalf("followed the redirect to the key server (%d hits)", k.hits.Load())
	}
}
