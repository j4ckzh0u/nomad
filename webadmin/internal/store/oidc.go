package store

import (
	"database/sql"
	"errors"
	"strings"
	"time"
)

// OIDCConfig is the platform's single OIDC provider configuration.
// ClientSecret is stored encrypted; use Secret()/HasSecret for access.
type OIDCConfig struct {
	Enabled        bool   `json:"enabled"`
	Issuer         string `json:"issuer"`
	ClientID       string `json:"client_id"`
	ClientSecret   string `json:"-"` // decrypted, never serialized
	HasSecret      bool   `json:"has_client_secret"`
	RedirectURL    string `json:"redirect_url"` // optional override; empty = auto
	Scopes         string `json:"scopes"`
	UsernameClaim  string `json:"username_claim"`
	GroupsClaim    string `json:"groups_claim"`
	AutoProvision  bool   `json:"auto_provision"`
	DefaultRole    string `json:"default_role"`
	AllowedDomains string `json:"allowed_domains"` // comma-separated email domains; "" = any
	AdminGroups    string `json:"admin_groups"`    // comma-separated IdP groups granted admin
	UpdatedAt      int64  `json:"updated_at"`
}

const oidcCols = `enabled,issuer,client_id,client_secret,redirect_url,scopes,username_claim,groups_claim,auto_provision,default_role,allowed_domains,admin_groups,updated_at`

func (s *Store) scanOIDC(row interface{ Scan(...any) error }) (*OIDCConfig, error) {
	var c OIDCConfig
	var en, ap int
	var secret string
	err := row.Scan(&en, &c.Issuer, &c.ClientID, &secret, &c.RedirectURL, &c.Scopes,
		&c.UsernameClaim, &c.GroupsClaim, &ap, &c.DefaultRole, &c.AllowedDomains,
		&c.AdminGroups, &c.UpdatedAt)
	if err != nil {
		return nil, err
	}
	c.Enabled = en != 0
	c.AutoProvision = ap != 0
	c.HasSecret = secret != ""
	if secret != "" {
		if pt, err := s.decryptToken(secret); err == nil {
			c.ClientSecret = pt
		}
	}
	return &c, nil
}

// GetOIDCConfig returns the stored config, or a zero-value config if unset.
func (s *Store) GetOIDCConfig() (*OIDCConfig, error) {
	c, err := s.scanOIDC(s.db.QueryRow(`SELECT ` + oidcCols + ` FROM oidc_config WHERE id=1`))
	if errors.Is(err, sql.ErrNoRows) {
		return &OIDCConfig{Scopes: "openid email profile", UsernameClaim: "preferred_username",
			GroupsClaim: "groups", DefaultRole: "viewer"}, nil
	}
	return c, err
}

// getOIDCConfigTx reads the config within an existing transaction (snapshot
// consistency during backup builds).
func (s *Store) getOIDCConfigTx(tx *sql.Tx) (*OIDCConfig, error) {
	c, err := s.scanOIDC(tx.QueryRow(`SELECT ` + oidcCols + ` FROM oidc_config WHERE id=1`))
	if errors.Is(err, sql.ErrNoRows) {
		return &OIDCConfig{Scopes: "openid email profile", UsernameClaim: "preferred_username",
			GroupsClaim: "groups", DefaultRole: "viewer"}, nil
	}
	return c, err
}

// SaveOIDCConfig upserts the config. An empty ClientSecret keeps the stored one.
func (s *Store) SaveOIDCConfig(c *OIDCConfig) error {
	secret := c.ClientSecret
	if secret == "" {
		// Keep existing secret.
		var existing string
		_ = s.db.QueryRow(`SELECT client_secret FROM oidc_config WHERE id=1`).Scan(&existing)
		secret = existing
	} else {
		enc, err := s.encryptToken(secret)
		if err != nil {
			return err
		}
		secret = enc
	}
	en, ap := 0, 0
	if c.Enabled {
		en = 1
	}
	if c.AutoProvision {
		ap = 1
	}
	c.UpdatedAt = time.Now().Unix()
	_, err := s.db.Exec(`INSERT INTO oidc_config (id,`+oidcCols+`) VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET `+oidcUpdateCols,
		en, c.Issuer, c.ClientID, secret, c.RedirectURL, c.Scopes,
		c.UsernameClaim, c.GroupsClaim, ap, c.DefaultRole,
		c.AllowedDomains, c.AdminGroups, c.UpdatedAt)
	return err
}

const oidcUpdateCols = `enabled=excluded.enabled,issuer=excluded.issuer,client_id=excluded.client_id,
client_secret=excluded.client_secret,redirect_url=excluded.redirect_url,scopes=excluded.scopes,
username_claim=excluded.username_claim,groups_claim=excluded.groups_claim,
auto_provision=excluded.auto_provision,default_role=excluded.default_role,
allowed_domains=excluded.allowed_domains,admin_groups=excluded.admin_groups,updated_at=excluded.updated_at`

// ---------- user identities (OIDC subject links) ----------

// UserByIdentity resolves an OIDC (provider, issuer, sub) to a user id.
func (s *Store) UserByIdentity(provider, issuer, sub string) (int64, error) {
	var uid int64
	err := s.db.QueryRow(`SELECT user_id FROM user_identities WHERE provider=? AND issuer=? AND sub=?`,
		provider, issuer, sub).Scan(&uid)
	return uid, err
}

// UserByEmail resolves a user via a previously linked identity's email.
// Only emails recorded from a verified IdP claim at link time are considered.
func (s *Store) GetUserByEmail(email string) (*User, error) {
	if email == "" {
		return nil, sql.ErrNoRows
	}
	var uid int64
	err := s.db.QueryRow(`SELECT user_id FROM user_identities WHERE email=? LIMIT 1`, email).Scan(&uid)
	if err != nil {
		return nil, err
	}
	return s.GetUser(uid)
}

// LinkIdentity records a provider identity for a user (idempotent).
func (s *Store) LinkIdentity(provider, issuer, sub string, userID int64, email string) error {
	_, err := s.db.Exec(`INSERT OR IGNORE INTO user_identities (provider,issuer,sub,user_id,email,created_at)
		VALUES (?,?,?,?,?,?)`, provider, issuer, sub, userID, email, time.Now().Unix())
	return err
}

// UserIdentityEmail returns the stored email for an identity, "" if none.
func (s *Store) UserIdentityEmail(provider, issuer, sub string) string {
	var e string
	_ = s.db.QueryRow(`SELECT email FROM user_identities WHERE provider=? AND issuer=? AND sub=?`,
		provider, issuer, sub).Scan(&e)
	return e
}

// HasIdentity reports whether a user already has any OIDC identity linked.
func (s *Store) HasIdentity(userID int64) (bool, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM user_identities WHERE user_id=?`, userID).Scan(&n)
	return n > 0, err
}

// SplitList splits a comma-separated config value into trimmed non-empty items.
func SplitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
