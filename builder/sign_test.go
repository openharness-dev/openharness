package builder

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// verifyMinisig re-implements minisign's verification, independently of
// Sign, so the format is checked field by field.
func verifyMinisig(t *testing.T, pubB64, sigFile string, data []byte) error {
	t.Helper()
	pub, err := base64.StdEncoding.DecodeString(pubB64)
	if err != nil || len(pub) != 42 || string(pub[:2]) != "Ed" {
		t.Fatalf("bad public key %q", pubB64)
	}
	lines := strings.Split(strings.TrimRight(sigFile, "\n"), "\n")
	if len(lines) != 4 || !strings.HasPrefix(lines[0], "untrusted comment: ") || !strings.HasPrefix(lines[2], "trusted comment: ") {
		t.Fatalf("bad signature layout:\n%s", sigFile)
	}
	sigLine, _ := base64.StdEncoding.DecodeString(lines[1])
	if len(sigLine) != 74 || string(sigLine[:2]) != "ED" || !bytes.Equal(sigLine[2:10], pub[2:10]) {
		t.Fatalf("bad signature line")
	}
	h := newBlake2b512()
	h.Write(data)
	key := ed25519.PublicKey(pub[10:])
	if !ed25519.Verify(key, h.Sum(nil), sigLine[10:]) {
		return errBadSig
	}
	global, _ := base64.StdEncoding.DecodeString(lines[3])
	trusted := strings.TrimPrefix(lines[2], "trusted comment: ")
	if !ed25519.Verify(key, append(append([]byte{}, sigLine[10:]...), trusted...), global) {
		return errBadSig
	}
	return nil
}

type sigErr string

func (e sigErr) Error() string { return string(e) }

const errBadSig = sigErr("signature does not verify")

func TestSignerRoundTrip(t *testing.T) {
	s := NewSigner(bytes.Repeat([]byte{7}, 32))
	data := []byte("binary contents\x00\x01\x02")
	sig, err := s.Sign(bytes.NewReader(data), "agent-linux-amd64", time.Unix(1800000000, 0))
	if err != nil {
		t.Fatal(err)
	}
	if err := verifyMinisig(t, s.PublicKey(), sig, data); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sig, "trusted comment: timestamp:1800000000\tfile:agent-linux-amd64\thashed") {
		t.Fatalf("trusted comment missing:\n%s", sig)
	}
	if err := verifyMinisig(t, s.PublicKey(), sig, append(data, 'x')); err == nil {
		t.Fatal("tampered file verified")
	}
	tampered := strings.Replace(sig, "file:agent-linux-amd64", "file:evil", 1)
	if err := verifyMinisig(t, s.PublicKey(), tampered, data); err == nil {
		t.Fatal("tampered trusted comment verified")
	}
	if !strings.HasPrefix(s.PublicKeyFile(), "untrusted comment: minisign public key "+s.KeyIDHex()+"\n") {
		t.Fatalf("pub file = %q", s.PublicKeyFile())
	}
}

func TestLoadSignerPersistsKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keys", "signing.key")
	a, err := LoadSigner("", path)
	if err != nil {
		t.Fatal(err)
	}
	b, err := LoadSigner("", path)
	if err != nil || a.PublicKey() != b.PublicKey() {
		t.Fatalf("key changed across loads: %v", err)
	}
	st, _ := os.Stat(path)
	if st.Mode().Perm() != 0o600 {
		t.Fatalf("key file mode = %v", st.Mode().Perm())
	}
	seed := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{9}, 32))
	c, err := LoadSigner(seed, path)
	if err != nil || c.PublicKey() == a.PublicKey() {
		t.Fatal("env seed should take precedence over the file")
	}
	if _, err := LoadSigner("not base64!", path); err == nil {
		t.Fatal("bad env seed accepted")
	}
}

// TestMinisignInterop checks our signatures with the real minisign tool.
// CI installs it; locally the test is skipped if it isn't on PATH.
func TestMinisignInterop(t *testing.T) {
	bin, err := exec.LookPath("minisign")
	if err != nil {
		if os.Getenv("OPENHARNESS_REQUIRE_MINISIGN") != "" {
			t.Fatal("minisign is required here but not installed")
		}
		t.Skip("minisign not installed")
	}
	dir := t.TempDir()
	file := filepath.Join(dir, "agent-linux-amd64")
	data := bytes.Repeat([]byte("OpenHarness binary "), 5000)
	if err := os.WriteFile(file, data, 0o644); err != nil {
		t.Fatal(err)
	}
	s := NewSigner(bytes.Repeat([]byte{3}, 32))
	sig, err := s.Sign(bytes.NewReader(data), "agent-linux-amd64", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file+".minisig", []byte(sig), 0o644); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(bin, "-Vm", file, "-P", s.PublicKey()).CombinedOutput()
	if err != nil {
		t.Fatalf("minisign rejected our signature: %v\n%s", err, out)
	}
	// And it must reject a modified file.
	if err := os.WriteFile(file, append(data, '!'), 0o644); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command(bin, "-Vm", file, "-P", s.PublicKey()).CombinedOutput(); err == nil {
		t.Fatalf("minisign accepted a modified file:\n%s", out)
	}
}
