// Package objstore is a small client for S3-compatible object storage
// (Cloudflare R2), standard library only: put, get, list, delete and
// presigned downloads, signed with AWS Signature Version 4.
package objstore

import (
	"bytes"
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
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ErrNotFound means the object does not exist.
var ErrNotFound = errors.New("object not found")

// Store is one bucket.
type Store struct {
	endpoint *url.URL
	bucket   string
	keyID    string
	secret   string
	client   *http.Client
	now      func() time.Time
}

// New returns a client for bucket at endpoint, e.g.
// https://<account>.r2.cloudflarestorage.com. It returns nil, nil when no
// credentials are given: object storage is optional.
func New(endpoint, bucket, keyID, secret string) (*Store, error) {
	if keyID == "" && secret == "" {
		return nil, nil
	}
	u, err := url.Parse(strings.TrimRight(strings.TrimSpace(endpoint), "/"))
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") {
		return nil, errors.New("object storage endpoint must be an https URL")
	}
	// R2's dashboard shows the S3 URL with the bucket name on the end.
	if p := strings.Trim(u.Path, "/"); p != "" && p != bucket {
		return nil, fmt.Errorf("object storage endpoint names the bucket %q, but the bucket is set to %q", p, bucket)
	}
	u.Path = ""
	if bucket == "" || keyID == "" || secret == "" {
		return nil, errors.New("object storage needs a bucket, a key id and a secret")
	}
	return &Store{endpoint: u, bucket: bucket, keyID: keyID, secret: secret,
		client: &http.Client{Timeout: 15 * time.Minute}, now: time.Now}, nil
}

const region = "auto" // R2 has one region

func hexSHA(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func mac(key []byte, msg string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}

// esc is RFC 3986 percent-encoding, as SigV4 requires.
func esc(s string) string { return strings.ReplaceAll(url.QueryEscape(s), "+", "%20") }

func escPath(p string) string {
	parts := strings.Split(p, "/")
	for i := range parts {
		parts[i] = esc(parts[i])
	}
	return strings.Join(parts, "/")
}

func canonicalQuery(q url.Values) string {
	var out []string
	for k, vs := range q {
		for _, v := range vs {
			out = append(out, esc(k)+"="+esc(v))
		}
	}
	sort.Strings(out)
	return strings.Join(out, "&")
}

// signature computes the SigV4 signature. path is already escaped; headers
// are lowercase names to values and are all signed.
func signature(secret, region, method, path, query string, headers map[string]string, payloadHash string, now time.Time) (sig, signed, scope string) {
	names := make([]string, 0, len(headers))
	for n := range headers {
		names = append(names, n)
	}
	sort.Strings(names)
	var ch strings.Builder
	for _, n := range names {
		ch.WriteString(n + ":" + strings.TrimSpace(headers[n]) + "\n")
	}
	signed = strings.Join(names, ";")
	canonical := strings.Join([]string{method, path, query, ch.String(), signed, payloadHash}, "\n")
	stamp := now.UTC().Format("20060102T150405Z")
	scope = stamp[:8] + "/" + region + "/s3/aws4_request"
	toSign := "AWS4-HMAC-SHA256\n" + stamp + "\n" + scope + "\n" + hexSHA([]byte(canonical))
	k := mac(mac(mac(mac([]byte("AWS4"+secret), stamp[:8]), region), "s3"), "aws4_request")
	return hex.EncodeToString(mac(k, toSign)), signed, scope
}

func (s *Store) do(ctx context.Context, method, key string, q url.Values, body io.Reader, size int64, payloadHash string, extra map[string]string) (*http.Response, error) {
	path := "/" + esc(s.bucket)
	if key != "" {
		path += "/" + escPath(key)
	}
	query := canonicalQuery(q)
	target := s.endpoint.Scheme + "://" + s.endpoint.Host + path
	if query != "" {
		target += "?" + query
	}
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.ContentLength = size
	}
	now := s.now()
	h := map[string]string{"host": s.endpoint.Host, "x-amz-content-sha256": payloadHash, "x-amz-date": now.UTC().Format("20060102T150405Z")}
	for n, v := range extra {
		if v != "" {
			h[n] = v
		}
	}
	sig, signed, scope := signature(s.secret, region, method, path, query, h, payloadHash, now)
	for n, v := range h {
		if n != "host" {
			req.Header.Set(n, v)
		}
	}
	req.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+s.keyID+"/"+scope+", SignedHeaders="+signed+", Signature="+sig)
	res, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("object storage: %w", err)
	}
	if res.StatusCode/100 == 2 {
		return res, nil
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound && key != "" {
		return nil, ErrNotFound
	}
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
	var e struct{ Code, Message string }
	_ = xml.Unmarshal(raw, &e)
	return nil, fmt.Errorf("object storage: HTTP %d %s %s", res.StatusCode, e.Code, e.Message)
}

// Put stores a small object.
func (s *Store) Put(ctx context.Context, key string, data []byte, ctype string) error {
	res, err := s.do(ctx, http.MethodPut, key, nil, bytes.NewReader(data), int64(len(data)), hexSHA(data), map[string]string{"content-type": ctype})
	if err != nil {
		return err
	}
	return res.Body.Close()
}

// PutFile stores a file, hashing it first so the service verifies the
// upload. Downloads are saved as filename.
func (s *Store) PutFile(ctx context.Context, key, path, ctype, filename string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	size, err := io.Copy(h, f)
	if err != nil {
		return err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	// NopCloser: the HTTP client would otherwise close f before we do.
	res, err := s.do(ctx, http.MethodPut, key, nil, io.NopCloser(f), size, hex.EncodeToString(h.Sum(nil)),
		map[string]string{"content-type": ctype, "content-disposition": `attachment; filename="` + filename + `"`})
	if err != nil {
		return err
	}
	return res.Body.Close()
}

// Get reads an object of at most max bytes.
func (s *Store) Get(ctx context.Context, key string, max int64) ([]byte, error) {
	res, err := s.do(ctx, http.MethodGet, key, nil, nil, 0, hexSHA(nil), nil)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err == nil && int64(len(b)) > max {
		err = errors.New("object storage: object is larger than expected")
	}
	return b, err
}

// Delete removes an object; a missing one is not an error.
func (s *Store) Delete(ctx context.Context, key string) error {
	res, err := s.do(ctx, http.MethodDelete, key, nil, nil, 0, hexSHA(nil), nil)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	return res.Body.Close()
}

// Object is one listed object.
type Object struct {
	Key          string    `xml:"Key"`
	LastModified time.Time `xml:"LastModified"`
	Size         int64     `xml:"Size"`
}

// List returns every object whose key starts with prefix.
func (s *Store) List(ctx context.Context, prefix string) ([]Object, error) {
	var out []Object
	token := ""
	for {
		q := url.Values{"list-type": {"2"}, "prefix": {prefix}}
		if token != "" {
			q.Set("continuation-token", token)
		}
		res, err := s.do(ctx, http.MethodGet, "", q, nil, 0, hexSHA(nil), nil)
		if err != nil {
			return nil, err
		}
		var page struct {
			Contents              []Object `xml:"Contents"`
			IsTruncated           bool     `xml:"IsTruncated"`
			NextContinuationToken string   `xml:"NextContinuationToken"`
		}
		err = xml.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(&page)
		res.Body.Close()
		if err != nil {
			return nil, fmt.Errorf("object storage: list: %w", err)
		}
		out = append(out, page.Contents...)
		if !page.IsTruncated || page.NextContinuationToken == "" {
			return out, nil
		}
		token = page.NextContinuationToken
	}
}

// Prune deletes objects under prefix last written before cutoff.
func (s *Store) Prune(ctx context.Context, prefix string, cutoff time.Time) (int, error) {
	objs, err := s.List(ctx, prefix)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, o := range objs {
		if o.LastModified.Before(cutoff) {
			if err := s.Delete(ctx, o.Key); err != nil {
				return n, err
			}
			n++
		}
	}
	return n, nil
}

// PresignGet returns a URL that downloads key until ttl passes, with no
// other credentials.
func (s *Store) PresignGet(key string, ttl time.Duration) string {
	q := url.Values{}
	return presign(s.endpoint.Scheme, s.endpoint.Host, "/"+esc(s.bucket)+"/"+escPath(key), q, s.keyID, s.secret, region, ttl, s.now())
}

func presign(scheme, host, path string, q url.Values, keyID, secret, region string, ttl time.Duration, now time.Time) string {
	stamp := now.UTC().Format("20060102T150405Z")
	q.Set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
	q.Set("X-Amz-Credential", keyID+"/"+stamp[:8]+"/"+region+"/s3/aws4_request")
	q.Set("X-Amz-Date", stamp)
	q.Set("X-Amz-Expires", strconv.Itoa(int(ttl.Seconds())))
	q.Set("X-Amz-SignedHeaders", "host")
	query := canonicalQuery(q)
	sig, _, _ := signature(secret, region, http.MethodGet, path, query, map[string]string{"host": host}, "UNSIGNED-PAYLOAD", now)
	return scheme + "://" + host + path + "?" + query + "&X-Amz-Signature=" + sig
}
