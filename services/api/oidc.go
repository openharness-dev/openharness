package main

// Our OIDC issuer. Customers' cloud accounts trust it: the role a connection
// creates in their AWS account can be assumed only with a token from this
// issuer whose subject names that exact connection. Tokens live 5 minutes
// and are minted per job, so OpenHarness holds no long-lived cloud
// credentials at all.
//
// The discovery document and JWKS are public (AWS fetches them):
//   <issuer>/.well-known/openid-configuration
//   <issuer>/jwks
// The issuer is SITE_URL + "/oidc"; the web app forwards /oidc/* here.
//
// Signing uses ES256 (P-256), which AWS STS accepts. The key comes from
// OIDC_SIGNING_KEY (base64 PKCS#8); without it a throwaway key is made and
// every connection breaks on restart.

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"
)

type OIDCIssuer struct {
	issuer string
	key    *ecdsa.PrivateKey
	kid    string
	now    func() time.Time
}

// NewOIDCIssuer loads the signing key (base64 PKCS#8 DER, or PEM) or, when
// keyB64 is empty, generates a throwaway one (ephemeral reports that).
func NewOIDCIssuer(issuer, keyB64 string) (o *OIDCIssuer, ephemeral bool, err error) {
	issuer = strings.TrimRight(issuer, "/")
	if !strings.HasPrefix(issuer, "https://") && !strings.HasPrefix(issuer, "http://") {
		return nil, false, errors.New("OIDC issuer must be an absolute URL")
	}
	var key *ecdsa.PrivateKey
	if strings.TrimSpace(keyB64) == "" {
		key, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		ephemeral = true
	} else {
		raw := strings.TrimSpace(keyB64)
		if strings.HasPrefix(raw, "-----BEGIN") {
			raw = strings.Join(strings.Fields(strings.NewReplacer("-----BEGIN PRIVATE KEY-----", "", "-----END PRIVATE KEY-----", "").Replace(raw)), "")
		}
		der, derr := base64.StdEncoding.DecodeString(raw)
		if derr != nil {
			return nil, false, errors.New("OIDC_SIGNING_KEY is not base64")
		}
		k, perr := x509.ParsePKCS8PrivateKey(der)
		ec, ok := k.(*ecdsa.PrivateKey)
		if perr != nil || !ok || ec.Curve != elliptic.P256() {
			return nil, false, errors.New("OIDC_SIGNING_KEY must be a PKCS#8 P-256 (ES256) private key")
		}
		key = ec
	}
	if err != nil {
		return nil, false, err
	}
	pub, _ := x509.MarshalPKIXPublicKey(&key.PublicKey)
	sum := sha256.Sum256(pub)
	return &OIDCIssuer{issuer: issuer, key: key, kid: base64.RawURLEncoding.EncodeToString(sum[:12]), now: time.Now}, ephemeral, nil
}

// GenerateOIDCKey returns a new key in the OIDC_SIGNING_KEY format.
func GenerateOIDCKey() (string, error) {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", err
	}
	der, err := x509.MarshalPKCS8PrivateKey(k)
	return base64.StdEncoding.EncodeToString(der), err
}

func (o *OIDCIssuer) Issuer() string { return o.issuer }

// IssuerHost is the issuer without its scheme, as AWS writes it in IAM
// condition keys ("app.openharness.tech/oidc:sub").
func (o *OIDCIssuer) IssuerHost() string {
	return strings.TrimPrefix(strings.TrimPrefix(o.issuer, "https://"), "http://")
}

// Mint signs a token for subject and audience, valid for ttl (at most 1 hour).
func (o *OIDCIssuer) Mint(subject, audience string, ttl time.Duration) (string, error) {
	if ttl <= 0 || ttl > time.Hour {
		return "", errors.New("token lifetime must be between 0 and 1 hour")
	}
	now := o.now()
	jti := make([]byte, 16)
	_, _ = rand.Read(jti)
	header, _ := json.Marshal(map[string]string{"alg": "ES256", "typ": "JWT", "kid": o.kid})
	claims, _ := json.Marshal(map[string]any{
		"iss": o.issuer, "sub": subject, "aud": audience,
		"iat": now.Unix(), "nbf": now.Add(-30 * time.Second).Unix(), "exp": now.Add(ttl).Unix(),
		"jti": base64.RawURLEncoding.EncodeToString(jti),
	})
	signing := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signing))
	r, s, err := ecdsa.Sign(rand.Reader, o.key, digest[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64) // JWS ES256: fixed-width r || s
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return signing + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

func (o *OIDCIssuer) jwk() map[string]string {
	return map[string]string{
		"kty": "EC", "crv": "P-256", "use": "sig", "alg": "ES256", "kid": o.kid,
		"x": base64.RawURLEncoding.EncodeToString(o.key.PublicKey.X.FillBytes(make([]byte, 32))),
		"y": base64.RawURLEncoding.EncodeToString(o.key.PublicKey.Y.FillBytes(make([]byte, 32))),
	}
}

func (o *OIDCIssuer) handleDiscovery(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, map[string]any{
		"issuer":                                o.issuer,
		"jwks_uri":                              o.issuer + "/jwks",
		"response_types_supported":              []string{"id_token"},
		"subject_types_supported":               []string{"public"},
		"id_token_signing_alg_values_supported": []string{"ES256"},
		"claims_supported":                      []string{"iss", "sub", "aud", "exp", "iat", "nbf", "jti"},
	})
}

func (o *OIDCIssuer) handleJWKS(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, map[string]any{"keys": []any{o.jwk()}})
}

// verifyES256 checks a token against a JWK; used by tests and as a
// self-check, the way AWS will verify it.
func verifyES256(token string, jwk map[string]string) (map[string]any, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed token")
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		return nil, errors.New("bad signature encoding")
	}
	x, _ := base64.RawURLEncoding.DecodeString(jwk["x"])
	y, _ := base64.RawURLEncoding.DecodeString(jwk["y"])
	pub := &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(x), Y: new(big.Int).SetBytes(y)}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		return nil, errors.New("signature does not verify")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, err
	}
	var claims map[string]any
	if err := json.Unmarshal(raw, &claims); err != nil {
		return nil, fmt.Errorf("claims: %w", err)
	}
	return claims, nil
}
