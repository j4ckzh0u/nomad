package api

import (
	"path/filepath"
	"testing"

	"github.com/hashicorp/nomad/webadmin/internal/store"
)

func newTestHandler(t *testing.T) *Handler {
	t.Helper()
	dir := t.TempDir()
	st, err := store.New(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	if err := st.SeedRBAC(); err != nil {
		t.Fatalf("seed: %v", err)
	}
	return &Handler{Store: st}
}

func TestResolveOIDCUser(t *testing.T) {
	h := newTestHandler(t)
	cfg := &store.OIDCConfig{
		Issuer: "https://sso.example.com", AutoProvision: true, DefaultRole: "viewer",
		UsernameClaim: "preferred_username", AllowedDomains: "example.com",
		AdminGroups: "platform-admins", GroupsClaim: "groups",
	}
	claims := func(sub, user, email string, groups ...string) map[string]any {
		m := map[string]any{"sub": sub, "preferred_username": user, "email": email,
			"name": user, "email_verified": true}
		if len(groups) > 0 {
			m["groups"] = groups
		}
		return m
	}

	// 1. Auto-provision creates a user with the default role and linked identity.
	u, err := h.resolveOIDCUser(cfg, claims("sub-1", "alice", "alice@example.com"), "1.2.3.4", "ua")
	if err != nil {
		t.Fatalf("provision: %v", err)
	}
	if u.Username != "alice" {
		t.Fatalf("username: %q", u.Username)
	}
	assigns, _ := h.Store.UserRoleAssignments(u.ID)
	if len(assigns) != 1 || assigns[0].RoleName != "viewer" {
		t.Fatalf("roles: %+v", assigns)
	}
	if uid, err := h.Store.UserByIdentity("oidc", cfg.Issuer, "sub-1"); err != nil || uid != u.ID {
		t.Fatalf("identity link: uid=%d err=%v", uid, err)
	}

	// 2. Same sub resolves to the same user.
	u2, err := h.resolveOIDCUser(cfg, claims("sub-1", "alice-renamed", "alice@example.com"), "", "")
	if err != nil || u2.ID != u.ID {
		t.Fatalf("re-resolve: %v %v", u2, err)
	}

	// 3. Different sub, same username → NO takeover: auto-provision hits the
	// UNIQUE username constraint and denies instead of binding to the account.
	if _, err := h.resolveOIDCUser(cfg, claims("sub-2", "alice", "other@example.com"), "", ""); err == nil {
		t.Fatal("username collision must not link")
	}

	// 3b. Different sub, same VERIFIED email → links to the existing account.
	u3b, err := h.resolveOIDCUser(cfg, claims("sub-2b", "alice2", "alice@example.com"), "", "")
	if err != nil || u3b.ID != u.ID {
		t.Fatalf("verified email should link: %v %v", u3b, err)
	}

	// 3c. Unverified email never links or passes the domain allowlist.
	unverified := claims("sub-2d", "eve", "alice@example.com")
	unverified["email_verified"] = false
	if _, err := h.resolveOIDCUser(cfg, unverified, "", ""); err == nil {
		t.Fatal("expected rejection when email_verified=false")
	}

	// 4. Email domain allowlist rejects foreign domains.
	if _, err := h.resolveOIDCUser(cfg, claims("sub-9", "bob", "bob@evil.com"), "", ""); err == nil {
		t.Fatal("expected domain rejection")
	}

	// 5. Auto-provision disabled → unknown user denied.
	cfgNoProv := *cfg
	cfgNoProv.AutoProvision = false
	cfgNoProv.AllowedDomains = ""
	if _, err := h.resolveOIDCUser(&cfgNoProv, claims("sub-10", "carol", "carol@example.com"), "", ""); err == nil {
		t.Fatal("expected denial when auto_provision off")
	}

	// 6. Admin group claim grants admin role.
	u4, err := h.resolveOIDCUser(cfg, claims("sub-11", "dave", "dave@example.com", "platform-admins"), "", "")
	if err != nil {
		t.Fatalf("admin provision: %v", err)
	}
	roles, _ := h.Store.UserRoleNames(u4.ID)
	found := false
	for _, r := range roles {
		if r == "admin" {
			found = true
		}
	}
	if !found {
		t.Fatalf("admin role not granted: %v", roles)
	}

	// 7. Missing sub rejected.
	if _, err := h.resolveOIDCUser(cfg, map[string]any{"preferred_username": "x"}, "", ""); err == nil {
		t.Fatal("expected missing-sub rejection")
	}
}

func TestOIDCStateSignVerify(t *testing.T) {
	h := newTestHandler(t)
	payload := `{"state":"abc","nonce":"def","exp":"9999999999"}`
	signed := h.Store.SignValue(payload)
	got, ok := h.Store.VerifyValue(signed)
	if !ok || got != payload {
		t.Fatalf("verify failed: ok=%v got=%q", ok, got)
	}
	if _, ok := h.Store.VerifyValue(signed + "x"); ok {
		t.Fatal("tampered signature accepted")
	}
	if _, ok := h.Store.VerifyValue("garbage"); ok {
		t.Fatal("garbage accepted")
	}
}

