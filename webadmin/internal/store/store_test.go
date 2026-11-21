package store

import (
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func newTestStore(t *testing.T) *Store {
	t.Helper()
	dir := t.TempDir()
	s, err := New(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestClusterTokenEncryptedAtRest(t *testing.T) {
	s := newTestStore(t)
	c := &Cluster{
		Name:      "c1",
		NomadAddr: "http://127.0.0.1:4646",
		Token:     "secret-nomad-token",
	}
	if err := s.CreateCluster(c); err != nil {
		t.Fatalf("create: %v", err)
	}

	// Raw DB value must not contain the plaintext token.
	var raw string
	if err := s.db.QueryRow(`SELECT token FROM clusters WHERE id=?`, c.ID).Scan(&raw); err != nil {
		t.Fatalf("raw read: %v", err)
	}
	if raw == "secret-nomad-token" || raw == "" {
		t.Fatalf("token stored in plaintext or empty: %q", raw)
	}

	got, err := s.GetCluster(c.ID)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Token != "secret-nomad-token" {
		t.Fatalf("token roundtrip failed: %q", got.Token)
	}
}

func TestClusterTokenLegacyPlaintextReadable(t *testing.T) {
	s := newTestStore(t)
	// Simulate a row written before encryption existed.
	if _, err := s.db.Exec(`INSERT INTO clusters (id,name,nomad_addr,token,status,created_at,updated_at)
		VALUES ('legacy','old','http://x:4646','plain-token','unknown',1,1)`); err != nil {
		t.Fatalf("insert legacy: %v", err)
	}
	got, err := s.GetCluster("legacy")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Token != "plain-token" {
		t.Fatalf("legacy token: %q", got.Token)
	}
}

func TestUpdateClusterKeepsEncryptedToken(t *testing.T) {
	s := newTestStore(t)
	c := &Cluster{Name: "c", NomadAddr: "http://x:4646", Token: "tok1"}
	if err := s.CreateCluster(c); err != nil {
		t.Fatal(err)
	}
	c.Name = "c2"
	if err := s.UpdateCluster(c); err != nil {
		t.Fatal(err)
	}
	got, _ := s.GetCluster(c.ID)
	if got.Token != "tok1" || got.Name != "c2" {
		t.Fatalf("after update: %+v", got)
	}
}

func TestUserCRUDAndSession(t *testing.T) {
	s := newTestStore(t)
	hash, err := bcrypt.GenerateFromPassword([]byte("pw"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	u, err := s.CreateUser("alice", string(hash), "Alice")
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.GetUserByUsername("alice")
	if err != nil || got.ID != u.ID {
		t.Fatalf("get user: %v %+v", err, got)
	}
	_, th, err := NewSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.CreateSession(th, u.ID, time.Hour, "1.2.3.4", "ua"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SessionUser(th); err != nil {
		t.Fatalf("session user: %v", err)
	}
	if err := s.DeleteUser(u.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetUserByUsername("alice"); err == nil {
		t.Fatal("user should be deleted")
	}
}
