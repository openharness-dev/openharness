package main

// Checking an AWS connection: exchange a token from our OIDC issuer for
// short-lived credentials (STS AssumeRoleWithWebIdentity, which needs no
// AWS credentials of our own), then make one read-only, signed EC2 call
// with them. Standard library only; the provisioning worker (Pulumi) does
// the real work later.

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

var (
	awsAccountRe = regexp.MustCompile(`^[0-9]{12}$`)
	awsRegionRe  = regexp.MustCompile(`^[a-z]{2}(-gov)?-[a-z]+-[0-9]$`)
	awsRoleArnRe = regexp.MustCompile(`^arn:aws:iam::([0-9]{12}):role/[\w+=,.@/-]{1,512}$`)
)

// CloudVerifier checks that a connection's role can be assumed with our
// token and that the credentials work. It returns the AWS account id.
type CloudVerifier interface {
	VerifyAWS(ctx context.Context, roleArn, region, webIdentityToken string) (accountID string, err error)
}

type awsVerifier struct {
	client *http.Client
	sts    func(region string) string
	ec2    func(region string) string
}

func newAWSVerifier() *awsVerifier {
	return &awsVerifier{
		client: &http.Client{Timeout: 15 * time.Second},
		sts:    func(region string) string { return "https://sts." + region + ".amazonaws.com/" },
		ec2:    func(region string) string { return "https://ec2." + region + ".amazonaws.com/" },
	}
}

type awsCreds struct{ AccessKeyID, SecretAccessKey, SessionToken string }

// awsError is a readable error from AWS (its code and message).
type awsError struct{ Code, Message string }

func (e awsError) Error() string { return e.Code + ": " + e.Message }

func (v *awsVerifier) VerifyAWS(ctx context.Context, roleArn, region, token string) (string, error) {
	form := url.Values{
		"Action": {"AssumeRoleWithWebIdentity"}, "Version": {"2011-06-15"},
		"RoleArn": {roleArn}, "RoleSessionName": {"openharness-verify"},
		"WebIdentityToken": {token}, "DurationSeconds": {"900"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, v.sts(region), strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	body, err := v.do(req)
	if err != nil {
		return "", fmt.Errorf("assume role: %w", err)
	}
	var out struct {
		Result struct {
			Credentials struct {
				AccessKeyID     string `xml:"AccessKeyId"`
				SecretAccessKey string `xml:"SecretAccessKey"`
				SessionToken    string `xml:"SessionToken"`
			} `xml:"Credentials"`
			AssumedRoleUser struct {
				Arn string `xml:"Arn"`
			} `xml:"AssumedRoleUser"`
		} `xml:"AssumeRoleWithWebIdentityResult"`
	}
	if err := xml.Unmarshal(body, &out); err != nil || out.Result.Credentials.AccessKeyID == "" {
		return "", errors.New("assume role: unexpected response from AWS STS")
	}
	// arn:aws:sts::<account>:assumed-role/<role>/<session>
	account := ""
	if p := strings.Split(out.Result.AssumedRoleUser.Arn, ":"); len(p) > 4 {
		account = p[4]
	}
	c := out.Result.Credentials
	creds := awsCreds{c.AccessKeyID, c.SecretAccessKey, c.SessionToken}

	// A read-only call in the default region proves the credentials work
	// there (and that the region is enabled for the account).
	q := url.Values{"Action": {"DescribeAvailabilityZones"}, "Version": {"2016-11-15"}}
	ec2req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.ec2(region)+"?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	signV4(ec2req, nil, creds, region, "ec2", time.Now())
	if _, err := v.do(ec2req); err != nil {
		return "", fmt.Errorf("check EC2 access in %s: %w", region, err)
	}
	return account, nil
}

func (v *awsVerifier) do(req *http.Request) ([]byte, error) {
	res, err := v.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != http.StatusOK {
		// STS: <ErrorResponse><Error><Code>; EC2: <Response><Errors><Error><Code>.
		var e struct {
			Code    string `xml:"Error>Code"`
			Message string `xml:"Error>Message"`
			EC2     []struct {
				Code    string `xml:"Code"`
				Message string `xml:"Message"`
			} `xml:"Errors>Error"`
		}
		_ = xml.Unmarshal(body, &e)
		if e.Code == "" && len(e.EC2) > 0 {
			e.Code, e.Message = e.EC2[0].Code, e.EC2[0].Message
		}
		if e.Code == "" {
			return nil, fmt.Errorf("HTTP %d", res.StatusCode)
		}
		return nil, awsError{e.Code, e.Message}
	}
	return body, nil
}

// signV4 signs req in place (AWS Signature Version 4, header form). The same
// algorithm as runtime/awssm.go, checked against the same published vector.
func signV4(req *http.Request, body []byte, c awsCreds, region, service string, now time.Time) {
	amzDate := now.UTC().Format("20060102T150405Z")
	day := amzDate[:8]
	req.Header.Set("X-Amz-Date", amzDate)
	if c.SessionToken != "" {
		req.Header.Set("X-Amz-Security-Token", c.SessionToken)
	}
	names := []string{"host"}
	vals := map[string]string{"host": req.URL.Host}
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
	esc := func(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") }
	for _, k := range keys {
		vs := append([]string(nil), q[k]...)
		sort.Strings(vs)
		for _, v := range vs {
			cq = append(cq, esc(k)+"="+esc(v))
		}
	}
	payload := sha256.Sum256(body)
	canonical := strings.Join([]string{req.Method, path, strings.Join(cq, "&"), ch.String(), signed, hex.EncodeToString(payload[:])}, "\n")
	scope := day + "/" + region + "/" + service + "/aws4_request"
	h := sha256.Sum256([]byte(canonical))
	toSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + hex.EncodeToString(h[:])
	mac := func(key []byte, msg string) []byte {
		m := hmac.New(sha256.New, key)
		m.Write([]byte(msg))
		return m.Sum(nil)
	}
	k := mac(mac(mac(mac([]byte("AWS4"+c.SecretAccessKey), day), region), service), "aws4_request")
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+c.AccessKeyID+"/"+scope+", SignedHeaders="+signed+", Signature="+hex.EncodeToString(mac(k, toSign)))
}
