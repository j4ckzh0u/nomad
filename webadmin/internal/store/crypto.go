package store

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// tokenKeyFile is where the auto-generated encryption key lives.
const tokenKeyFile = "token.key"

const encPrefix = "enc:v1:"

// loadTokenKey returns the 32-byte AES key used to encrypt cluster tokens.
// Order: WEBADMIN_TOKEN_KEY env (64-hex chars or arbitrary passphrase -> sha256),
// else a random key persisted in the data dir with 0600 perms.
func loadTokenKey(dataDir string) ([]byte, error) {
	if v := strings.TrimSpace(os.Getenv("WEBADMIN_TOKEN_KEY")); v != "" {
		if k, err := hex.DecodeString(v); err == nil && len(k) == 32 {
			return k, nil
		}
		sum := sha256.Sum256([]byte(v))
		return sum[:], nil
	}
	p := filepath.Join(dataDir, tokenKeyFile)
	if b, err := os.ReadFile(p); err == nil && len(b) >= 32 {
		return b[:32], nil
	}
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		return nil, err
	}
	if err := os.WriteFile(p, k, 0o600); err != nil {
		return nil, fmt.Errorf("write token key: %w", err)
	}
	return k, nil
}

func (s *Store) encryptToken(plain string) (string, error) {
	if plain == "" || strings.HasPrefix(plain, encPrefix) {
		return plain, nil
	}
	block, err := aes.NewCipher(s.tokenKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ct := gcm.Seal(nonce, nonce, []byte(plain), nil)
	return encPrefix + base64.StdEncoding.EncodeToString(ct), nil
}

func (s *Store) decryptToken(stored string) (string, error) {
	if !strings.HasPrefix(stored, encPrefix) {
		return stored, nil // legacy plaintext row
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, encPrefix))
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(s.tokenKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("token ciphertext too short")
	}
	pt, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return "", err
	}
	return string(pt), nil
}

// SignValue HMAC-signs a value with the store key: "<b64payload>.<b64sig>".
func (s *Store) SignValue(payload string) string {
	mac := hmac.New(sha256.New, s.tokenKey)
	mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + sig
}

// VerifyValue checks an HMAC-signed value produced by SignValue.
func (s *Store) VerifyValue(signed string) (string, bool) {
	i := strings.LastIndex(signed, ".")
	if i <= 0 {
		return "", false
	}
	payload, err := base64.RawURLEncoding.DecodeString(signed[:i])
	if err != nil {
		return "", false
	}
	mac := hmac.New(sha256.New, s.tokenKey)
	mac.Write(payload)
	want := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(signed[i+1:]), []byte(want)) {
		return "", false
	}
	return string(payload), true
}
