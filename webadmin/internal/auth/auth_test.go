package auth

import (
	"path/filepath"
	"testing"

	"github.com/hashicorp/nomad/webadmin/internal/store"
	"golang.org/x/crypto/bcrypt"
)

func testService(t *testing.T, maxFails int) *Service {
	t.Helper()
	dir := t.TempDir()
	st, err := store.New(filepath.Join(dir, "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	hash, _ := bcrypt.GenerateFromPassword([]byte("pw123"), bcrypt.MinCost)
	if _, err := st.CreateUser("u1", string(hash), "U1"); err != nil {
		t.Fatal(err)
	}
	return &Service{Store: st, MaxLoginFails: maxFails}
}

func TestLoginSuccessAndFailure(t *testing.T) {
	svc := testService(t, 0)
	tok, u, err := svc.Login("u1", "pw123", "10.0.0.1", "ua")
	if err != nil || tok == "" || u.Username != "u1" {
		t.Fatalf("login: %v %+v", err, u)
	}
	if _, _, err := svc.Login("u1", "bad", "10.0.0.1", "ua"); err == nil {
		t.Fatal("bad password should fail")
	}
	if _, _, err := svc.Login("nope", "pw123", "10.0.0.1", "ua"); err == nil {
		t.Fatal("unknown user should fail")
	}
}

func TestLoginRateLimit(t *testing.T) {
	svc := testService(t, 3)
	for i := 0; i < 3; i++ {
		if _, _, err := svc.Login("u1", "wrong", "10.0.0.9", "ua"); err == nil {
			t.Fatalf("attempt %d should fail", i)
		}
	}
	// Locked: even correct password is rejected for this IP.
	if _, _, err := svc.Login("u1", "pw123", "10.0.0.9", "ua"); err != ErrRateLimited {
		t.Fatalf("expected ErrRateLimited, got %v", err)
	}
	// A different IP is unaffected.
	if _, _, err := svc.Login("u1", "pw123", "10.0.0.10", "ua"); err != nil {
		t.Fatalf("other IP should login: %v", err)
	}
}
