package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestOIDCIssuer(t *testing.T) {
	keyB64, err := GenerateOIDCKey()
	if err != nil {
		t.Fatal(err)
	}
	o, ephemeral, err := NewOIDCIssuer("https://app.example.test/oidc/", keyB64)
	if err != nil || ephemeral {
		t.Fatalf("load key: %v ephemeral=%v", err, ephemeral)
	}
	again, _, _ := NewOIDCIssuer("https://app.example.test/oidc", keyB64)
	if again.kid != o.kid {
		t.Fatal("same key, different kid")
	}
	if o.IssuerHost() != "app.example.test/oidc" {
		t.Fatalf("issuer host = %q", o.IssuerHost())
	}
	// P-256 and short RSA keys are refused, not silently accepted.
	ecKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	ecDER, _ := x509.MarshalPKCS8PrivateKey(ecKey)
	shortKey, _ := rsa.GenerateKey(rand.Reader, 2048)
	shortDER, _ := x509.MarshalPKCS8PrivateKey(shortKey)
	for _, bad := range []string{"not base64!", "aGVsbG8=", base64.StdEncoding.EncodeToString(ecDER), base64.StdEncoding.EncodeToString(shortDER)} {
		if _, _, err := NewOIDCIssuer("https://x.test/oidc", bad); err == nil {
			t.Errorf("key %q accepted", bad)
		}
	}
	if _, _, err := NewOIDCIssuer("x.test/oidc", ""); err == nil {
		t.Error("relative issuer accepted")
	}

	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil)), oidc: o}
	h := s.Handler()
	get := func(path string) map[string]any {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != 200 {
			t.Fatalf("GET %s = %d", path, rec.Code)
		}
		var v map[string]any
		json.Unmarshal(rec.Body.Bytes(), &v)
		return v
	}
	disc := get("/oidc/.well-known/openid-configuration")
	if disc["issuer"] != "https://app.example.test/oidc" || disc["jwks_uri"] != "https://app.example.test/oidc/jwks" {
		t.Fatalf("discovery = %v", disc)
	}
	jwks := get("/oidc/jwks")["keys"].([]any)
	jwk := map[string]string{}
	for k, v := range jwks[0].(map[string]any) {
		jwk[k] = v.(string)
	}

	tok, err := o.Mint("org:o1:connection:c1", "sts.amazonaws.com", 5*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := verifyToken(tok, jwk)
	if err != nil {
		t.Fatal(err)
	}
	exp := int64(claims["exp"].(float64)) - int64(claims["iat"].(float64))
	if claims["iss"] != o.Issuer() || claims["sub"] != "org:o1:connection:c1" || claims["aud"] != "sts.amazonaws.com" || exp != 300 || claims["jti"] == "" {
		t.Fatalf("claims = %v", claims)
	}
	// Tampering breaks the signature.
	parts := strings.Split(tok, ".")
	forged := parts[0] + "." + strings.TrimRight(parts[1], "Q") + "A." + parts[2]
	if _, err := verifyToken(forged, jwk); err == nil {
		t.Fatal("tampered token verified")
	}
	if _, err := o.Mint("s", "a", 2*time.Hour); err == nil {
		t.Fatal("2-hour token minted")
	}
}

func TestSignV4Vector(t *testing.T) {
	req, _ := http.NewRequest("GET", "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08", nil)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=utf-8")
	now, _ := time.Parse("20060102T150405Z", "20150830T123600Z")
	signV4(req, nil, awsCreds{"AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", ""}, "us-east-1", "iam", now)
	if !strings.HasSuffix(req.Header.Get("Authorization"), "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7") {
		t.Fatalf("Authorization = %s", req.Header.Get("Authorization"))
	}
}

// fakeAWS plays STS (checking the web identity token against our JWKS) and
// EC2 (checking the request is signed with the credentials STS issued).
func fakeAWS(t *testing.T, o *OIDCIssuer, deny string) *awsVerifier {
	t.Helper()
	jwk := o.jwk()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/sts/":
			r.ParseForm()
			claims, err := verifyToken(r.PostForm.Get("WebIdentityToken"), jwk)
			if deny == "sts" || err != nil || r.PostForm.Get("Action") != "AssumeRoleWithWebIdentity" || claims["aud"] != "sts.amazonaws.com" {
				w.WriteHeader(403)
				io.WriteString(w, `<ErrorResponse><Error><Code>AccessDenied</Code><Message>Not authorized to perform sts:AssumeRoleWithWebIdentity</Message></Error></ErrorResponse>`)
				return
			}
			account := strings.Split(r.PostForm.Get("RoleArn"), ":")[4]
			io.WriteString(w, `<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult>
				<Credentials><AccessKeyId>ASIATEMP</AccessKeyId><SecretAccessKey>tempsecret</SecretAccessKey><SessionToken>tok</SessionToken></Credentials>
				<AssumedRoleUser><Arn>arn:aws:sts::`+account+`:assumed-role/OpenHarnessDeployer-x/openharness-verify</Arn></AssumedRoleUser>
				</AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`)
		case r.URL.Path == "/ec2/":
			if deny == "ec2" || !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=ASIATEMP/") || r.Header.Get("X-Amz-Security-Token") != "tok" {
				w.WriteHeader(403)
				io.WriteString(w, `<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>You are not authorized to perform this operation.</Message></Error></Errors></Response>`)
				return
			}
			io.WriteString(w, `<DescribeAvailabilityZonesResponse/>`)
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	return &awsVerifier{
		client: srv.Client(),
		sts:    func(string) string { return "http://" + u.Host + "/sts/" },
		ec2:    func(string) string { return "http://" + u.Host + "/ec2/" },
	}
}

func TestAWSVerifier(t *testing.T) {
	o, _, _ := NewOIDCIssuer("https://app.example.test/oidc", "")
	tok, _ := o.Mint("org:o:connection:c", "sts.amazonaws.com", time.Minute)
	role := "arn:aws:iam::123456789012:role/OpenHarnessDeployer-x"

	acct, err := fakeAWS(t, o, "").VerifyAWS(t.Context(), role, "us-east-1", tok)
	if err != nil || acct != "123456789012" {
		t.Fatalf("verify = %q, %v", acct, err)
	}
	if _, err := fakeAWS(t, o, "sts").VerifyAWS(t.Context(), role, "us-east-1", tok); err == nil || !strings.Contains(err.Error(), "AccessDenied") {
		t.Fatalf("STS denial = %v", err)
	}
	if _, err := fakeAWS(t, o, "ec2").VerifyAWS(t.Context(), role, "us-east-1", tok); err == nil || !strings.Contains(err.Error(), "UnauthorizedOperation") {
		t.Fatalf("EC2 denial = %v", err)
	}
	other, _, _ := NewOIDCIssuer("https://evil.test/oidc", "")
	forged, _ := other.Mint("org:o:connection:c", "sts.amazonaws.com", time.Minute)
	if _, err := fakeAWS(t, o, "").VerifyAWS(t.Context(), role, "us-east-1", forged); err == nil {
		t.Fatal("token from another issuer accepted")
	}
}

func TestCFNTemplate(t *testing.T) {
	o, _, _ := NewOIDCIssuer("https://app.example.test/oidc", "")
	c := Connection{ID: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", Name: `Prod "main": #1`}
	out := renderCFN(o, "org-1", c)
	for _, want := range []string{
		`"app.example.test/oidc:sub": "org:org-1:connection:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"`,
		`"app.example.test/oidc:aud": sts.amazonaws.com`,
		"Url: https://app.example.test/oidc",
		"RoleName: OpenHarnessDeployer-0c1d2e3f4a5b",
		"secret:openharness/0c1d2e3f4a5b/*",
		`"iam:PassedToService": ec2.amazonaws.com`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("template is missing %s", want)
		}
	}
	if strings.Contains(out, `"main"`) || strings.Contains(out, "{{") {
		t.Fatal("unsafe name or placeholder left in template")
	}
}

func TestPercentileBound(t *testing.T) {
	h := []int64{90, 5, 4, 1, 0, 0, 0, 0, 0, 0}
	if p := percentileBound(h, 0.95); p == nil || *p != 250 {
		t.Fatalf("p95 = %v", p)
	}
	if percentileBound(make([]int64, 10), 0.95) != nil {
		t.Fatal("p95 of nothing")
	}
	if percentileBound([]int64{0, 0, 0, 0, 0, 0, 0, 0, 0, 10}, 0.95) != nil {
		t.Fatal("open bucket should have no bound")
	}
}
