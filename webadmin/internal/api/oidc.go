package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
)

const oidcStateCookie = "webadmin_oidc_state"

// providerCache avoids a .well-known fetch on every login attempt.
var providerCache = struct {
	sync.Mutex
	issuer   string
	provider *oidc.Provider
	err      error
	at       time.Time
}{}

func oidcProvider(ctx context.Context, issuer string) (*oidc.Provider, error) {
	providerCache.Lock()
	defer providerCache.Unlock()
	if providerCache.provider != nil && providerCache.issuer == issuer &&
		time.Since(providerCache.at) < 10*time.Minute {
		return providerCache.provider, providerCache.err
	}
	p, err := oidc.NewProvider(ctx, issuer)
	providerCache.issuer, providerCache.provider, providerCache.err, providerCache.at =
		issuer, p, err, time.Now()
	return p, err
}

func randomToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// redirectBase resolves the externally-visible base URL of webadmin.
func (h *Handler) redirectBase(r *http.Request) string {
	if h.Config.BaseURL != "" {
		return strings.TrimSuffix(h.Config.BaseURL, "/")
	}
	scheme := r.Header.Get("X-Forwarded-Proto")
	if scheme == "" {
		scheme = "http"
		if r.TLS != nil {
			scheme = "https"
		}
	}
	return scheme + "://" + r.Host
}

func (h *Handler) oidcRedirectURL(cfg *store.OIDCConfig, r *http.Request) string {
	if cfg.RedirectURL != "" {
		return cfg.RedirectURL
	}
	return h.redirectBase(r) + "/api/v1/auth/oidc/callback"
}

// oidcEnabled is public — the login page uses it to show the SSO button.
func (h *Handler) oidcEnabled(w http.ResponseWriter, r *http.Request) {
	cfg, err := h.Store.GetOIDCConfig()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": cfg.Enabled && cfg.Issuer != "" && cfg.ClientID != "",
	})
}

func (h *Handler) oidcLogin(w http.ResponseWriter, r *http.Request) {
	cfg, err := h.Store.GetOIDCConfig()
	if err != nil || !cfg.Enabled || cfg.Issuer == "" || cfg.ClientID == "" {
		writeErr(w, http.StatusNotFound, "oidc not configured")
		return
	}
	p, err := oidcProvider(r.Context(), cfg.Issuer)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "oidc discovery failed: "+err.Error())
		return
	}
	state, nonce := randomToken(), randomToken()
	oauth2Cfg := &oauth2.Config{
		ClientID:     cfg.ClientID,
		ClientSecret: cfg.ClientSecret,
		RedirectURL:  h.oidcRedirectURL(cfg, r),
		Endpoint:     p.Endpoint(),
		Scopes:       store.SplitList(cfg.Scopes),
	}
	if len(oauth2Cfg.Scopes) == 0 {
		oauth2Cfg.Scopes = []string{oidc.ScopeOpenID, "email", "profile"}
	}

	// State+nonce travel in an HMAC-signed, short-lived cookie.
	payload, _ := json.Marshal(map[string]string{
		"state": state, "nonce": nonce, "exp": fmt.Sprint(time.Now().Add(10 * time.Minute).Unix()),
	})
	http.SetCookie(w, &http.Cookie{
		Name: oidcStateCookie, Value: h.Store.SignValue(string(payload)), Path: "/api/v1/auth/oidc",
		HttpOnly: true, Secure: h.Auth.SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: 600,
	})
	http.Redirect(w, r, oauth2Cfg.AuthCodeURL(state, oidc.Nonce(nonce)), http.StatusFound)
}

func (h *Handler) oidcCallback(w http.ResponseWriter, r *http.Request) {
	fail := func(msg string) {
		h.Audit.Record(r, "", "auth.oidc.fail", http.StatusUnauthorized, msg)
		http.Redirect(w, r, "/?sso_error="+url.QueryEscape(msg), http.StatusFound)
	}

	cfg, err := h.Store.GetOIDCConfig()
	if err != nil || !cfg.Enabled {
		fail("oidc not configured")
		return
	}

	// Verify state cookie.
	var stateCookie *http.Cookie
	for _, c := range r.Cookies() {
		if c.Name == oidcStateCookie {
			stateCookie = c
		}
	}
	if stateCookie == nil {
		fail("missing state cookie")
		return
	}
	raw, ok := h.Store.VerifyValue(stateCookie.Value)
	if !ok {
		fail("invalid state")
		return
	}
	var st struct {
		State string `json:"state"`
		Nonce string `json:"nonce"`
		Exp   string `json:"exp"`
	}
	if json.Unmarshal([]byte(raw), &st) != nil || st.State == "" || st.Nonce == "" {
		fail("corrupt state")
		return
	}
	if exp, _ := strconv.ParseInt(st.Exp, 10, 64); exp < time.Now().Unix() {
		fail("state expired")
		return
	}
	if r.URL.Query().Get("state") != st.State {
		fail("state mismatch")
		return
	}
	clearOIDCStateCookie(w, h.Auth.SecureCookies)

	if r.URL.Query().Get("error") != "" {
		fail("provider error: " + r.URL.Query().Get("error"))
		return
	}
	code := r.URL.Query().Get("code")
	if code == "" {
		fail("missing code")
		return
	}

	p, err := oidcProvider(r.Context(), cfg.Issuer)
	if err != nil {
		fail("oidc discovery failed")
		return
	}
	oauth2Cfg := &oauth2.Config{
		ClientID:     cfg.ClientID,
		ClientSecret: cfg.ClientSecret,
		RedirectURL:  h.oidcRedirectURL(cfg, r),
		Endpoint:     p.Endpoint(),
		Scopes:       store.SplitList(cfg.Scopes),
	}
	tok, err := oauth2Cfg.Exchange(r.Context(), code)
	if err != nil {
		fail("token exchange failed: " + err.Error())
		return
	}
	rawID, ok := tok.Extra("id_token").(string)
	if !ok || rawID == "" {
		fail("no id_token in response")
		return
	}
	verifier := p.Verifier(&oidc.Config{ClientID: cfg.ClientID})
	idToken, err := verifier.Verify(r.Context(), rawID)
	if err != nil {
		fail("id_token verification failed: " + err.Error())
		return
	}
	if idToken.Nonce != st.Nonce {
		fail("nonce mismatch")
		return
	}
	var claims map[string]any
	if err := idToken.Claims(&claims); err != nil {
		fail("claims decode failed")
		return
	}

	// Resolve platform user.
	u, err := h.resolveOIDCUser(cfg, claims, h.clientIP(r), r.UserAgent())
	if err != nil {
		fail(err.Error())
		return
	}

	token, _, err := store.NewSessionToken()
	if err != nil {
		fail("session error")
		return
	}
	if err := h.Store.CreateSession(store.HashToken(token), u.ID, auth.SessionTTL, h.clientIP(r), r.UserAgent()); err != nil {
		fail("session error")
		return
	}
	h.Auth.SetCookie(w, token)
	h.Audit.Record(r, "", "auth.oidc.login", http.StatusOK, u.Username)
	http.Redirect(w, r, "/", http.StatusFound)
}

// resolveOIDCUser maps IdP claims to a platform user: existing identity →
// verified-email match (links identity) → auto-provision → deny.
func (h *Handler) resolveOIDCUser(cfg *store.OIDCConfig, claims map[string]any, ip, ua string) (*store.User, error) {
	sub, _ := claims["sub"].(string)
	if sub == "" {
		return nil, errors.New("id_token missing sub")
	}
	email, _ := claims["email"].(string)
	emailVerified := claimBool(claims, "email_verified")

	// Email domain allowlist: only trust verified emails.
	if domains := store.SplitList(cfg.AllowedDomains); len(domains) > 0 {
		ok := false
		if email != "" && emailVerified {
			for _, d := range domains {
				if strings.HasSuffix(strings.ToLower(email), "@"+strings.ToLower(d)) {
					ok = true
					break
				}
			}
		}
		if !ok {
			return nil, errors.New("verified email in allowed domain required")
		}
	}

	// 1. Existing identity link.
	if uid, err := h.Store.UserByIdentity("oidc", cfg.Issuer, sub); err == nil {
		u, err := h.Store.GetUser(uid)
		if err == nil && u.Status == "active" {
			return u, nil
		}
		return nil, errors.New("linked account disabled")
	}

	// Username + display name from configured claims.
	username := claimString(claims, cfg.UsernameClaim)
	if username == "" {
		username = email
	}
	if username == "" {
		username = sub
	}
	displayName := claimString(claims, "name")
	if displayName == "" {
		displayName = username
	}

	// 2. Verified-email match → link identity to an existing account.
	// Matching by unverified username/email claims would let anyone who can
	// register an IdP account take over the colliding platform account.
	if email != "" && emailVerified {
		if u, err := h.Store.GetUserByEmail(email); err == nil {
			if u.Status != "active" {
				return nil, errors.New("account disabled")
			}
			_ = h.Store.LinkIdentity("oidc", cfg.Issuer, sub, u.ID, email)
			h.applyGroupRoles(cfg, claims, u)
			return u, nil
		}
	}

	// 3. Auto-provision (never grants an existing account's identity).
	if !cfg.AutoProvision {
		return nil, errors.New("no platform account for " + username + " (auto-provision disabled)")
	}
	u, err := h.Store.CreateUser(username, "!oidc-no-password-login", displayName)
	if err != nil {
		return nil, errors.New("provision failed: " + err.Error())
	}
	if rid, err := h.Store.RoleID(cfg.DefaultRole); err == nil && cfg.DefaultRole != "" {
		_ = h.Store.AssignRoleToUser(u.ID, rid, "")
	}
	_ = h.Store.LinkIdentity("oidc", cfg.Issuer, sub, u.ID, email)
	h.applyGroupRoles(cfg, claims, u)
	return u, nil
}

// claimBool reads a boolean claim, tolerating string-typed values.
func claimBool(claims map[string]any, key string) bool {
	switch v := claims[key].(type) {
	case bool:
		return v
	case string:
		return strings.EqualFold(v, "true")
	default:
		return false
	}
}

// applyGroupRoles grants admin when the user's IdP groups intersect admin_groups.
func (h *Handler) applyGroupRoles(cfg *store.OIDCConfig, claims map[string]any, u *store.User) {
	admins := store.SplitList(cfg.AdminGroups)
	if len(admins) == 0 {
		return
	}
	groups := claimStringSlice(claims, cfg.GroupsClaim)
	for _, want := range admins {
		for _, g := range groups {
			if strings.EqualFold(g, want) {
				if rid, err := h.Store.RoleID("admin"); err == nil {
					_ = h.Store.AssignRoleToUser(u.ID, rid, "")
				}
				return
			}
		}
	}
}

func claimString(claims map[string]any, key string) string {
	if key == "" {
		return ""
	}
	if v, ok := claims[key].(string); ok {
		return v
	}
	return ""
}

func claimStringSlice(claims map[string]any, key string) []string {
	v, ok := claims[key]
	if !ok {
		return nil
	}
	switch t := v.(type) {
	case string:
		return []string{t}
	case []any:
		out := make([]string, 0, len(t))
		for _, e := range t {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
		return out
	case []string:
		return t
	}
	return nil
}

func clearOIDCStateCookie(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, &http.Cookie{
		Name: oidcStateCookie, Value: "", Path: "/api/v1/auth/oidc",
		HttpOnly: true, Secure: secure, MaxAge: -1,
	})
}

// ---------- admin: OIDC configuration ----------

// oidcConfigView is the admin-facing view — secret is write-only.
func oidcConfigView(c *store.OIDCConfig) map[string]any {
	return map[string]any{
		"enabled": c.Enabled, "issuer": c.Issuer, "client_id": c.ClientID,
		"has_client_secret": c.HasSecret, "redirect_url": c.RedirectURL,
		"scopes": c.Scopes, "username_claim": c.UsernameClaim,
		"groups_claim": c.GroupsClaim, "auto_provision": c.AutoProvision,
		"default_role": c.DefaultRole, "allowed_domains": c.AllowedDomains,
		"admin_groups": c.AdminGroups, "updated_at": c.UpdatedAt,
	}
}

func (h *Handler) getOIDCConfig(w http.ResponseWriter, r *http.Request) {
	cfg, err := h.Store.GetOIDCConfig()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	view := oidcConfigView(cfg)
	view["computed_redirect_url"] = h.oidcRedirectURL(cfg, r)
	writeJSON(w, http.StatusOK, view)
}

func (h *Handler) putOIDCConfig(w http.ResponseWriter, r *http.Request) {
	// OIDCConfig.ClientSecret is json:"-"; accept it via a dedicated field.
	var body struct {
		store.OIDCConfig
		ClientSecret string `json:"client_secret"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	req := body.OIDCConfig
	req.ClientSecret = body.ClientSecret
	// Validate.
	if req.Enabled && (req.Issuer == "" || req.ClientID == "") {
		writeErr(w, http.StatusBadRequest, "issuer and client_id required to enable")
		return
	}
	if req.Issuer != "" && !strings.HasPrefix(req.Issuer, "https://") && !strings.HasPrefix(req.Issuer, "http://") {
		writeErr(w, http.StatusBadRequest, "issuer must be an https:// or http:// URL")
		return
	}
	if req.DefaultRole != "" {
		if _, err := h.Store.RoleID(req.DefaultRole); err != nil {
			writeErr(w, http.StatusBadRequest, "unknown default_role: "+req.DefaultRole)
			return
		}
	}
	if req.Scopes == "" {
		req.Scopes = "openid email profile"
	}
	if req.UsernameClaim == "" {
		req.UsernameClaim = "preferred_username"
	}
	if req.GroupsClaim == "" {
		req.GroupsClaim = "groups"
	}
	if err := h.Store.SaveOIDCConfig(&req); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, "", "sso.oidc.update", http.StatusOK, req.Issuer)
	saved, _ := h.Store.GetOIDCConfig()
	writeJSON(w, http.StatusOK, oidcConfigView(saved))
}

// testOIDC performs an OIDC discovery fetch to validate the issuer.
func (h *Handler) testOIDC(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Issuer string `json:"issuer"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Issuer == "" {
		// Fall back to stored issuer.
		cfg, _ := h.Store.GetOIDCConfig()
		req.Issuer = cfg.Issuer
	}
	if req.Issuer == "" {
		writeErr(w, http.StatusBadRequest, "issuer required")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	p, err := oidc.NewProvider(ctx, req.Issuer)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	ep := p.Endpoint()
	var meta struct {
		JWKSURI string `json:"jwks_uri"`
	}
	_ = p.Claims(&meta)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":                     true,
		"authorization_endpoint": ep.AuthURL,
		"token_endpoint":         ep.TokenURL,
		"jwks_uri":               meta.JWKSURI,
	})
}
