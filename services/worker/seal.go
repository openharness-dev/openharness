package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"errors"
)

// Deployment state is encrypted before it leaves the worker: Pulumi's export
// contains the stack's secrets in the clear. AES-256-GCM with a key derived
// from PULUMI_CONFIG_PASSPHRASE (a random value, so HKDF is enough) and a
// fresh salt. name is authenticated, so one deployment's copy can't be
// swapped for another's.
const sealMagic = "OHSTATE1"

func sealKey(passphrase string, salt []byte) (cipher.AEAD, error) {
	key, err := hkdf.Key(sha256.New, []byte(passphrase), salt, "openharness deployment state", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func seal(passphrase, name string, plain []byte) ([]byte, error) {
	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	gcm, err := sealKey(passphrase, salt)
	if err != nil {
		return nil, err
	}
	// The key is used once (fresh salt), so a zero nonce is safe.
	out := append([]byte(sealMagic), salt...)
	return gcm.Seal(out, make([]byte, gcm.NonceSize()), plain, []byte(name)), nil
}

func unseal(passphrase, name string, b []byte) ([]byte, error) {
	if len(b) < len(sealMagic)+32 || string(b[:len(sealMagic)]) != sealMagic {
		return nil, errors.New("not an encrypted state file")
	}
	salt, ct := b[len(sealMagic):len(sealMagic)+32], b[len(sealMagic)+32:]
	gcm, err := sealKey(passphrase, salt)
	if err != nil {
		return nil, err
	}
	plain, err := gcm.Open(nil, make([]byte, gcm.NonceSize()), ct, []byte(name))
	if err != nil {
		return nil, errors.New("cannot decrypt it: PULUMI_CONFIG_PASSPHRASE is not the one it was saved with, or the file is damaged")
	}
	return plain, nil
}
