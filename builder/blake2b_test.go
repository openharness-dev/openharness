package builder

import (
	"bytes"
	"encoding/hex"
	"testing"
)

func TestBlake2b512Vectors(t *testing.T) {
	sum := func(p []byte) string {
		h := newBlake2b512()
		h.Write(p)
		return hex.EncodeToString(h.Sum(nil))
	}
	cases := map[string]string{
		// RFC 7693, Appendix A.
		"abc": "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923",
		// The empty string.
		"": "786a02f742015903c6c6fd852552d272912f4740e15847618a86e217f71f5419d25e1031afee585313896444934eb04b903a685b1448b755d56f701afe9be2ce",
		// Commonly published vector.
		"The quick brown fox jumps over the lazy dog": "a8add4bdddfd93e4877d2746e62817b116364a1fa7bc148d95090bc7333b3673f82401cf7aa2e4cb1ecd90296e3f14cb5413f8ed77be73045b13914cdcd6a918",
	}
	for in, want := range cases {
		if got := sum([]byte(in)); got != want {
			t.Errorf("BLAKE2b-512(%q) = %s, want %s", in, got, want)
		}
	}
	// Block boundaries: exactly one block, one block + 1, and streamed in
	// odd-sized writes must all match a single write.
	for _, n := range []int{127, 128, 129, 255, 256, 257, 1000} {
		data := bytes.Repeat([]byte{0xa5}, n)
		one := sum(data)
		h := newBlake2b512()
		for i := 0; i < n; i += 7 {
			h.Write(data[i:min(i+7, n)])
		}
		if got := hex.EncodeToString(h.Sum(nil)); got != one {
			t.Errorf("n=%d: streamed %s != single %s", n, got, one)
		}
	}
}
