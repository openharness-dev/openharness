package builder

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Signer signs build artifacts in minisign's format, so anyone can verify a
// download with the standard tool and our published public key:
//
//	minisign -Vm research-bot-linux-amd64 -P <public key>
//
// Signatures are prehashed ("ED"): Ed25519 over the BLAKE2b-512 hash of the
// file, plus a signed trusted comment naming the file and the time.
type Signer struct {
	priv  ed25519.PrivateKey
	keyID [8]byte
}

// LoadSigner reads a base64 Ed25519 seed from envSeed if set; otherwise it
// reads (or creates, mode 0600) a seed file at path, so the key survives
// restarts on the data volume.
func LoadSigner(envSeed, path string) (*Signer, error) {
	var seed []byte
	switch {
	case strings.TrimSpace(envSeed) != "":
		b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(envSeed))
		if err != nil || len(b) != ed25519.SeedSize {
			return nil, errors.New("signing key must be a base64 32-byte Ed25519 seed")
		}
		seed = b
	default:
		b, err := os.ReadFile(path)
		switch {
		case err == nil:
			seed, err = base64.StdEncoding.DecodeString(strings.TrimSpace(string(b)))
			if err != nil || len(seed) != ed25519.SeedSize {
				return nil, fmt.Errorf("signing key file %s is corrupt", path)
			}
		case errors.Is(err, os.ErrNotExist):
			seed = make([]byte, ed25519.SeedSize)
			if _, err := rand.Read(seed); err != nil {
				return nil, err
			}
			if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
				return nil, err
			}
			if err := os.WriteFile(path, []byte(base64.StdEncoding.EncodeToString(seed)+"\n"), 0o600); err != nil {
				return nil, err
			}
		default:
			return nil, err
		}
	}
	return NewSigner(seed), nil
}

// NewSigner builds a signer from a 32-byte seed. The key id is derived from
// the public key, so the same seed always has the same id.
func NewSigner(seed []byte) *Signer {
	priv := ed25519.NewKeyFromSeed(seed)
	s := &Signer{priv: priv}
	h := newBlake2b512()
	h.Write(priv.Public().(ed25519.PublicKey))
	copy(s.keyID[:], h.Sum(nil))
	return s
}

// KeyIDHex is the key id as minisign prints it.
func (s *Signer) KeyIDHex() string {
	return fmt.Sprintf("%016X", binary.LittleEndian.Uint64(s.keyID[:]))
}

// PublicKey is the base64 public key (what goes after minisign's -P).
func (s *Signer) PublicKey() string {
	b := append([]byte("Ed"), s.keyID[:]...)
	b = append(b, s.priv.Public().(ed25519.PublicKey)...)
	return base64.StdEncoding.EncodeToString(b)
}

// PublicKeyFile is the content of a minisign .pub file.
func (s *Signer) PublicKeyFile() string {
	return "untrusted comment: minisign public key " + s.KeyIDHex() + "\n" + s.PublicKey() + "\n"
}

// Sign returns the content of a .minisig file for the data read from r.
func (s *Signer) Sign(r io.Reader, filename string, now time.Time) (string, error) {
	h := newBlake2b512()
	if _, err := io.Copy(h, r); err != nil {
		return "", err
	}
	sig := ed25519.Sign(s.priv, h.Sum(nil))
	line := append([]byte("ED"), s.keyID[:]...)
	line = append(line, sig...)
	// The trusted comment is signed too (the "global" signature), so its
	// file name and timestamp can't be altered without detection.
	trusted := fmt.Sprintf("timestamp:%d\tfile:%s\thashed", now.Unix(), strings.NewReplacer("\n", " ", "\r", " ").Replace(filename))
	global := ed25519.Sign(s.priv, append(append([]byte{}, sig...), trusted...))
	return "untrusted comment: signature from OpenHarness (key " + s.KeyIDHex() + ")\n" +
		base64.StdEncoding.EncodeToString(line) + "\n" +
		"trusted comment: " + trusted + "\n" +
		base64.StdEncoding.EncodeToString(global) + "\n", nil
}
