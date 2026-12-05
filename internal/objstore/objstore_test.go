package objstore

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"openharness/internal/objstore/objtest"
)

// The worked examples from AWS's S3 Signature Version 4 documentation.
func TestPublishedVectors(t *testing.T) {
	const id, secret, host = "AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "examplebucket.s3.amazonaws.com"
	now := time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC)
	sig, _, _ := signature(secret, "us-east-1", "GET", "/test.txt", "", map[string]string{
		"host": host, "range": "bytes=0-9", "x-amz-content-sha256": hexSHA(nil), "x-amz-date": "20130524T000000Z",
	}, hexSHA(nil), now)
	if sig != "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41" {
		t.Fatalf("GET object signature = %s", sig)
	}
	u := presign("https", host, "/test.txt", url.Values{}, id, secret, "us-east-1", 24*time.Hour, now)
	if !strings.HasSuffix(u, "X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404") {
		t.Fatalf("presigned URL = %s", u)
	}
}

func TestStore(t *testing.T) {
	srv := objtest.New(t)
	s, err := New(srv.URL, "bucket", "id", "secret")
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if _, err := s.Get(ctx, "nope", 10); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing object: %v", err)
	}
	f := filepath.Join(t.TempDir(), "f")
	os.WriteFile(f, []byte("hello"), 0o600)
	if err := s.PutFile(ctx, "a/b c.bin", f, "application/octet-stream", "agent.exe"); err != nil {
		t.Fatal(err)
	}
	if err := s.Put(ctx, "a/old", []byte("x"), "text/plain"); err != nil {
		t.Fatal(err)
	}
	if b, err := s.Get(ctx, "a/b c.bin", 10); err != nil || string(b) != "hello" {
		t.Fatalf("get = %q %v", b, err)
	}
	if _, err := s.Get(ctx, "a/b c.bin", 3); err == nil {
		t.Fatal("size limit ignored")
	}
	res, err := http.Get(s.PresignGet("a/b c.bin", time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	if string(b) != "hello" || res.Header.Get("Content-Disposition") != `attachment; filename="agent.exe"` {
		t.Fatalf("presigned download = %q %v", b, res.Header)
	}
	srv.Age("a/old", 48*time.Hour)
	if n, err := s.Prune(ctx, "a/", time.Now().Add(-24*time.Hour)); n != 1 || err != nil || len(srv.Keys()) != 1 {
		t.Fatalf("prune = %d %v, left %v", n, err, srv.Keys())
	}
	if err := s.Delete(ctx, "never"); err != nil {
		t.Fatal(err)
	}
}

func TestNew(t *testing.T) {
	if s, err := New("", "", "", ""); s != nil || err != nil {
		t.Fatal("no credentials should mean no store")
	}
	if _, err := New("https://acct.r2.cloudflarestorage.com/b", "b", "k", "s"); err != nil {
		t.Fatalf("endpoint with the bucket on the end: %v", err)
	}
	for _, c := range [][4]string{{"http://example.com", "b", "k", "s"}, {"https://x.test/other", "b", "k", "s"}, {"https://x.test", "", "k", "s"}, {"https://x.test", "b", "k", ""}} {
		if _, err := New(c[0], c[1], c[2], c[3]); err == nil {
			t.Errorf("accepted %v", c)
		}
	}
}
