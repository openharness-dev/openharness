package runtime

// A minimal AWS client for one call, Secrets Manager GetSecretValue, using
// only the standard library: Signature Version 4 signing and instance-role
// credentials from the EC2 instance metadata service (IMDSv2). Deployed
// agents read their secrets this way, so the runtime needs no AWS SDK.

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

type awsCreds struct {
	AccessKeyID     string
	SecretAccessKey string
	SessionToken    string
	Expires         time.Time
}

// Overridable in tests.
var (
	imdsBase   = "http://169.254.169.254"
	smEndpoint = func(region string) string { return "https://secretsmanager." + region + ".amazonaws.com" }
	awsHTTP    = &http.Client{Timeout: 10 * time.Second} // never the sandboxed transport: IMDS is link-local
)

// signV4 signs req in place (AWS Signature Version 4, header form).
func signV4(req *http.Request, body []byte, c awsCreds, region, service string, now time.Time) {
	amzDate := now.UTC().Format("20060102T150405Z")
	day := amzDate[:8]
	req.Header.Set("X-Amz-Date", amzDate)
	if c.SessionToken != "" {
		req.Header.Set("X-Amz-Security-Token", c.SessionToken)
	}
	host := req.Host
	if host == "" {
		host = req.URL.Host
	}

	names := []string{"host"}
	vals := map[string]string{"host": host}
	for k, v := range req.Header {
		lk := strings.ToLower(k)
		if lk == "authorization" || lk == "user-agent" || lk == "content-length" {
			continue
		}
		names = append(names, lk)
		vals[lk] = strings.Join(strings.Fields(strings.Join(v, ",")), " ")
	}
	sort.Strings(names)
	var ch strings.Builder
	for _, n := range names {
		ch.WriteString(n + ":" + vals[n] + "\n")
	}
	signed := strings.Join(names, ";")

	path := req.URL.EscapedPath()
	if path == "" {
		path = "/"
	}
	q := req.URL.Query()
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var cq []string
	for _, k := range keys {
		vs := append([]string(nil), q[k]...)
		sort.Strings(vs)
		for _, v := range vs {
			cq = append(cq, awsEscape(k)+"="+awsEscape(v))
		}
	}
	payload := sha256.Sum256(body)
	canonical := strings.Join([]string{req.Method, path, strings.Join(cq, "&"), ch.String(), signed, hex.EncodeToString(payload[:])}, "\n")
	scope := day + "/" + region + "/" + service + "/aws4_request"
	ch2 := sha256.Sum256([]byte(canonical))
	toSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(ch2[:])

	k := hmacSHA256([]byte("AWS4"+c.SecretAccessKey), day)
	k = hmacSHA256(k, region)
	k = hmacSHA256(k, service)
	k = hmacSHA256(k, "aws4_request")
	sig := hex.EncodeToString(hmacSHA256(k, toSign))
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+c.AccessKeyID+"/"+scope+", SignedHeaders="+signed+", Signature="+sig)
}

func hmacSHA256(key []byte, msg string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}

// awsEscape is RFC 3986 percent-encoding as SigV4 requires.
func awsEscape(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}

// credentialSource returns current credentials: the standard environment
// variables if set (local testing, other hosts), else the instance role via
// IMDSv2, cached until shortly before they expire.
type credentialSource struct {
	mu     sync.Mutex
	cached awsCreds
}

func (cs *credentialSource) get(ctx context.Context) (awsCreds, error) {
	if id, key := os.Getenv("AWS_ACCESS_KEY_ID"), os.Getenv("AWS_SECRET_ACCESS_KEY"); id != "" && key != "" {
		return awsCreds{AccessKeyID: id, SecretAccessKey: key, SessionToken: os.Getenv("AWS_SESSION_TOKEN")}, nil
	}
	cs.mu.Lock()
	defer cs.mu.Unlock()
	if cs.cached.AccessKeyID != "" && time.Until(cs.cached.Expires) > 5*time.Minute {
		return cs.cached, nil
	}
	tok, err := imdsToken(ctx)
	if err != nil {
		return awsCreds{}, err
	}
	role, err := imdsGet(ctx, tok, "/latest/meta-data/iam/security-credentials/")
	if err != nil {
		return awsCreds{}, fmt.Errorf("no instance role: %w", err)
	}
	role = strings.TrimSpace(strings.SplitN(role, "\n", 2)[0])
	raw, err := imdsGet(ctx, tok, "/latest/meta-data/iam/security-credentials/"+role)
	if err != nil {
		return awsCreds{}, err
	}
	var v struct {
		AccessKeyId, SecretAccessKey, Token string
		Expiration                          time.Time
	}
	if err := json.Unmarshal([]byte(raw), &v); err != nil || v.AccessKeyId == "" {
		return awsCreds{}, errors.New("instance metadata returned no credentials")
	}
	cs.cached = awsCreds{AccessKeyID: v.AccessKeyId, SecretAccessKey: v.SecretAccessKey, SessionToken: v.Token, Expires: v.Expiration}
	return cs.cached, nil
}

func imdsToken(ctx context.Context) (string, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut, imdsBase+"/latest/api/token", nil)
	req.Header.Set("X-aws-ec2-metadata-token-ttl-seconds", "21600")
	res, err := awsHTTP.Do(req)
	if err != nil {
		return "", fmt.Errorf("instance metadata unreachable (not on EC2?): %w", err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	if res.StatusCode != 200 {
		return "", fmt.Errorf("instance metadata token: HTTP %d", res.StatusCode)
	}
	return string(b), nil
}

func imdsGet(ctx context.Context, token, path string) (string, error) {
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, imdsBase+path, nil)
	req.Header.Set("X-aws-ec2-metadata-token", token)
	res, err := awsHTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if res.StatusCode != 200 {
		return "", fmt.Errorf("instance metadata %s: HTTP %d", path, res.StatusCode)
	}
	return string(b), nil
}

// regionOf takes the region from a secret ARN, else AWS_REGION /
// AWS_DEFAULT_REGION, else the instance's placement.
func regionOf(ctx context.Context, secretID string) (string, error) {
	if p := strings.Split(secretID, ":"); len(p) > 4 && p[0] == "arn" && p[3] != "" {
		return p[3], nil
	}
	for _, k := range []string{"AWS_REGION", "AWS_DEFAULT_REGION"} {
		if v := os.Getenv(k); v != "" {
			return v, nil
		}
	}
	tok, err := imdsToken(ctx)
	if err != nil {
		return "", errors.New("set AWS_REGION or use a full secret ARN")
	}
	r, err := imdsGet(ctx, tok, "/latest/meta-data/placement/region")
	return strings.TrimSpace(r), err
}

// getSecretValue returns the SecretString of a Secrets Manager secret.
func getSecretValue(ctx context.Context, cs *credentialSource, secretID string) (string, error) {
	region, err := regionOf(ctx, secretID)
	if err != nil {
		return "", err
	}
	creds, err := cs.get(ctx)
	if err != nil {
		return "", err
	}
	body, _ := json.Marshal(map[string]string{"SecretId": secretID})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, smEndpoint(region)+"/", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-amz-json-1.1")
	req.Header.Set("X-Amz-Target", "secretsmanager.GetSecretValue")
	signV4(req, body, creds, region, "secretsmanager", time.Now())
	res, err := awsHTTP.Do(req)
	if err != nil {
		return "", fmt.Errorf("secrets manager: %w", err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != 200 {
		var e struct {
			Type    string `json:"__type"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(raw, &e)
		return "", fmt.Errorf("secrets manager: HTTP %d %s %s", res.StatusCode, e.Type, e.Message)
	}
	var v struct {
		SecretString string `json:"SecretString"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		return "", fmt.Errorf("secrets manager: %w", err)
	}
	return v.SecretString, nil
}
