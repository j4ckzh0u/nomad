package store

import (
	"bytes"
	"compress/gzip"
	"io"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func mustGunzip(t *testing.T, data []byte) []byte {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func newBackupTestStore(t *testing.T) *Store {
	t.Helper()
	s, err := New(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	if err := s.SeedRBAC(); err != nil {
		t.Fatalf("seed: %v", err)
	}
	return s
}

func TestBackupRestoreRoundtrip(t *testing.T) {
	s := newBackupTestStore(t)

	// Seed state: users with roles, a cluster, an OIDC config, an identity.
	hash, err := bcrypt.GenerateFromPassword([]byte("pw-1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	alice, err := s.CreateUser("alice", string(hash), "Alice")
	if err != nil {
		t.Fatal(err)
	}
	bob, err := s.CreateUser("bob", string(hash), "Bob")
	if err != nil {
		t.Fatal(err)
	}
	adminRole, _ := s.RoleID("admin")
	viewerRole, _ := s.RoleID("viewer")
	if err := s.AssignRoleToUser(alice.ID, adminRole, ""); err != nil {
		t.Fatal(err)
	}
	if err := s.AssignRoleToUser(bob.ID, viewerRole, ""); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateCluster(&Cluster{ID: "c1", Name: "prod", NomadAddr: "https://nomad:4646", Token: "secret-tok", VerifyTLS: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveOIDCConfig(&OIDCConfig{Enabled: true, Issuer: "https://idp", ClientID: "cid", ClientSecret: "sec", AutoProvision: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.LinkIdentity("oidc", "https://idp", "sub-1", alice.ID, "alice@x.com"); err != nil {
		t.Fatal(err)
	}
	// A live session that must be cleared by restore.
	if err := s.CreateSession("sess-1", bob.ID, time.Hour, "ip", "ua"); err != nil {
		t.Fatal(err)
	}

	b, err := s.CreateBackup("before change", "admin")
	if err != nil {
		t.Fatalf("create backup: %v", err)
	}
	if b.Size <= 0 || b.Checksum == "" || b.CreatedBy != "admin" {
		t.Fatalf("backup meta: %+v", b)
	}

	// Mutate state after the backup: delete bob, change cluster addr, add a cluster.
	if err := s.DeleteUser(bob.ID); err != nil {
		t.Fatal(err)
	}
	c1, _ := s.GetCluster("c1")
	c1.NomadAddr = "https://changed:4646"
	if err := s.UpdateCluster(c1); err != nil {
		t.Fatal(err)
	}
	if err := s.CreateCluster(&Cluster{ID: "c2", Name: "staging", NomadAddr: "https://staging:4646"}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetUserStatus(alice.ID, "disabled"); err != nil {
		t.Fatal(err)
	}

	// Restore.
	restored, err := s.RestoreBackup(b.ID, "admin2")
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.RestoredBy != "admin2" || restored.RestoredAt == 0 {
		t.Fatalf("restore mark: %+v", restored)
	}

	// Users are back, alice active again.
	users, err := s.ListUsers()
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 2 {
		t.Fatalf("users after restore: %d", len(users))
	}
	aliceNow, err := s.GetUser(alice.ID)
	if err != nil || aliceNow.Status != "active" {
		t.Fatalf("alice: %+v err=%v", aliceNow, err)
	}
	if u, err := s.GetUserByUsername("bob"); err != nil || u.Status != "active" {
		t.Fatalf("bob missing after restore")
	}
	// Roles survived.
	assigns, _ := s.UserRoleAssignments(alice.ID)
	if len(assigns) != 1 || assigns[0].RoleName != "admin" {
		t.Fatalf("alice roles: %+v", assigns)
	}
	// Only the backed-up cluster exists, with the original addr and a working token.
	clusters, err := s.ListClusters()
	if err != nil || len(clusters) != 1 {
		t.Fatalf("clusters after restore: %d err=%v", len(clusters), err)
	}
	if clusters[0].NomadAddr != "https://nomad:4646" || clusters[0].Token != "secret-tok" {
		t.Fatalf("cluster restored wrong: %+v", clusters[0])
	}
	// OIDC config restored, including the secret.
	cfg, err := s.GetOIDCConfig()
	if err != nil || !cfg.Enabled || cfg.ClientSecret != "sec" {
		t.Fatalf("oidc after restore: %+v err=%v", cfg, err)
	}
	// Identity link survived.
	if uid, err := s.UserByIdentity("oidc", "https://idp", "sub-1"); err != nil || uid != alice.ID {
		t.Fatalf("identity: uid=%d err=%v", uid, err)
	}
	// Sessions were cleared.
	if u, err := s.SessionUser("sess-1"); err != nil || u != nil {
		t.Fatal("session survived restore")
	}
	// RBAC seed rows came back from the snapshot.
	if n, _ := s.UserHasPermission(alice.ID, "", "admin", "*"); !n {
		t.Fatal("admin permission lost after restore")
	}
}

func TestRestoreRejectsCorruptBackup(t *testing.T) {
	s := newBackupTestStore(t)
	b, err := s.CreateBackup("ok", "admin")
	if err != nil {
		t.Fatal(err)
	}
	// Tamper with the stored blob directly.
	if _, err := s.db.Exec(`UPDATE backups SET data=data||? WHERE id=?`, []byte("x"), b.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestoreBackup(b.ID, "admin"); err == nil {
		t.Fatal("expected checksum failure")
	}
	// Deleting the backup removes it.
	if err := s.DeleteBackup(b.ID); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.ListBackups(); len(list) != 0 {
		t.Fatal("backup not deleted")
	}
}

func TestGetBackupDataDecodes(t *testing.T) {
	s := newBackupTestStore(t)
	b, err := s.CreateBackup("", "admin")
	if err != nil {
		t.Fatal(err)
	}
	data, meta, err := s.GetBackupData(b.ID)
	if err != nil {
		t.Fatalf("get data: %v", err)
	}
	if meta.ID != b.ID || len(data) == 0 {
		t.Fatalf("meta/data mismatch: %v %d", meta.ID, len(data))
	}
	if _, err := parseSnapshot(mustGunzip(t, data)); err != nil {
		t.Fatalf("snapshot parse: %v", err)
	}
}
