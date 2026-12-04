// Package objtest is an in-memory S3-compatible server for tests.
package objtest

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

type object struct {
	data []byte
	disp string
	at   time.Time
}

// Server holds one bucket called "bucket". It checks that each request is
// signed (or presigned) and that uploads match their declared SHA-256.
type Server struct {
	URL  string
	mu   sync.Mutex
	objs map[string]object
	Down bool // answer 503 to everything
}

func New(t testing.TB) *Server {
	s := &Server{objs: map[string]object{}}
	srv := httptest.NewServer(http.HandlerFunc(s.serve))
	t.Cleanup(srv.Close)
	s.URL = srv.URL
	return s
}

func (s *Server) Keys() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []string
	for k := range s.objs {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Age moves an object's timestamp into the past.
func (s *Server) Age(key string, d time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	o := s.objs[key]
	o.at = o.at.Add(-d)
	s.objs[key] = o
}

func (s *Server) SetDown(down bool) { s.mu.Lock(); s.Down = down; s.mu.Unlock() }

func (s *Server) serve(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Down {
		w.WriteHeader(503)
		return
	}
	q := r.URL.Query()
	if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=") && q.Get("X-Amz-Signature") == "" {
		w.WriteHeader(403)
		io.WriteString(w, `<Error><Code>AccessDenied</Code><Message>unsigned</Message></Error>`)
		return
	}
	key, ok := strings.CutPrefix(r.URL.Path, "/bucket/")
	switch {
	case r.URL.Path == "/bucket" && r.Method == "GET":
		type item struct {
			Key          string
			LastModified time.Time
			Size         int
		}
		res := struct {
			XMLName  xml.Name `xml:"ListBucketResult"`
			Contents []item
		}{}
		for k, o := range s.objs {
			if strings.HasPrefix(k, q.Get("prefix")) {
				res.Contents = append(res.Contents, item{k, o.at.UTC(), len(o.data)})
			}
		}
		xml.NewEncoder(w).Encode(res)
	case !ok:
		w.WriteHeader(404)
	case r.Method == "PUT":
		b, _ := io.ReadAll(r.Body)
		sum := sha256.Sum256(b)
		if hex.EncodeToString(sum[:]) != r.Header.Get("X-Amz-Content-Sha256") {
			w.WriteHeader(400)
			io.WriteString(w, `<Error><Code>XAmzContentSHA256Mismatch</Code></Error>`)
			return
		}
		s.objs[key] = object{b, r.Header.Get("Content-Disposition"), time.Now()}
	case r.Method == "DELETE":
		delete(s.objs, key)
		w.WriteHeader(204)
	default:
		o, found := s.objs[key]
		if !found {
			w.WriteHeader(404)
			io.WriteString(w, `<Error><Code>NoSuchKey</Code></Error>`)
			return
		}
		if o.disp != "" {
			w.Header().Set("Content-Disposition", o.disp)
		}
		w.Write(o.data)
	}
}
