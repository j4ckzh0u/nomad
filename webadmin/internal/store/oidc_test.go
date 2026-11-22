package store

import (
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestOIDCConfigRoundTrip(t *testing.T) {
	s := newTestStore(t)

	// Defaults when unset.
	c, err := s.GetOIDCConfig()
	if err != nil {
		t.Fatalf("get default: %v", err)
	}
	if c.Enabled || c.Issuer != "" || c.HasSecret {
		t.Fatalf("expected empty default config, got %+v", c)
	}

	in := &OIDCConfig{
		Enabled: true, Issuer: "https://sso.example.com/realms/master",
		ClientID: "webadmin", ClientSecret: "s3cret",
		Scopes: "openid email profile groups", UsernameClaim: "preferred_username",
		GroupsClaim: "groups", AutoProvision: true, DefaultRole: "viewer",
		AllowedDomains: "example.com", AdminGroups: "platform-admins",
	}
	if err := s.SaveOIDCConfig(in); err != nil {
		t.Fatalf("save: %v", err)
	}

	out, err := s.GetOIDCConfig()
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if !out.Enabled || out.Issuer != in.Issuer || out.ClientID != in.ClientID {
		t.Fatalf("config mismatch: %+v", out)
	}
	if out.ClientSecret != "s3cret" || !out.HasSecret {
		t.Fatalf("secret not decrypted: has=%v", out.HasSecret)
	}

	// Secret must not be stored in plaintext.
	var raw string
	if err := s.db.QueryRow(`SELECT client_secret FROM oidc_config WHERE id=1`).Scan(&raw); err != nil {
		t.Fatalf("read raw: %v", err)
	}
	if raw == "s3cret" || raw == "" {
		t.Fatalf("secret stored in plaintext: %q", raw)
	}

	// Empty secret on update keeps the old one.
	out.ClientSecret = ""
	out.Issuer = "https://sso2.example.com/realms/master"
	if err := s.SaveOIDCConfig(out); err != nil {
		t.Fatalf("resave: %v", err)
	}
	out2, _ := s.GetOIDCConfig()
	if out2.ClientSecret != "s3cret" {
		t.Fatalf("secret lost on update: %q", out2.ClientSecret)
	}
	if out2.Issuer != "https://sso2.example.com/realms/master" {
		t.Fatalf("issuer not updated: %q", out2.Issuer)
	}
}

func TestUserIdentityLink(t *testing.T) {
	s := newTestStore(t)
	hash, _ := bcrypt.GenerateFromPassword([]byte("pw"), bcrypt.MinCost)
	u, err := s.CreateUser("alice", string(hash), "Alice")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}

	if _, err := s.UserByIdentity("oidc", "iss", "sub1"); err == nil {
		t.Fatal("expected no identity before link")
	}
	if err := s.LinkIdentity("oidc", "iss", "sub1", u.ID, "a@x.com"); err != nil {
		t.Fatalf("link: %v", err)
	}
	// Idempotent.
	if err := s.LinkIdentity("oidc", "iss", "sub1", u.ID, "a@x.com"); err != nil {
		t.Fatalf("relink: %v", err)
	}
	uid, err := s.UserByIdentity("oidc", "iss", "sub1")
	if err != nil || uid != u.ID {
		t.Fatalf("resolve: uid=%d err=%v", uid, err)
	}
	if got := s.UserIdentityEmail("oidc", "iss", "sub1"); got != "a@x.com" {
		t.Fatalf("email: %q", got)
	}
	if ok, _ := s.HasIdentity(u.ID); !ok {
		t.Fatal("HasIdentity false")
	}
	// Deleting the user cascades the identity.
	if err := s.DeleteUser(u.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := s.UserByIdentity("oidc", "iss", "sub1"); err == nil {
		t.Fatal("identity survived user delete")
	}
}
