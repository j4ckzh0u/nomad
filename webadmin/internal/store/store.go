// Package store provides SQLite persistence for webadmin.
package store

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

// Store wraps the SQLite database.
type Store struct {
	db       *sql.DB
	tokenKey []byte
}

// New opens (or creates) the SQLite database at path and runs migrations.
func New(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	key, err := loadTokenKey(filepath.Dir(path))
	if err != nil {
		db.Close()
		return nil, err
	}
	s := &Store{db: db, tokenKey: key}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// DB exposes the underlying handle for simple queries.
func (s *Store) DB() *sql.DB { return s.db }

func (s *Store) migrate() error {
	_, err := s.db.Exec(schema)
	return err
}

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS clusters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  nomad_addr TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  ca_cert TEXT NOT NULL DEFAULT '',
  verify_tls INTEGER NOT NULL DEFAULT 1,
  token TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown',
  last_check_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource TEXT NOT NULL,
  action TEXT NOT NULL,
  UNIQUE(resource, action)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  cluster_id TEXT REFERENCES clusters(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, role_id, cluster_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  cluster_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_cluster ON audit_logs(cluster_id);

CREATE TABLE IF NOT EXISTS oidc_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  issuer TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  client_secret TEXT NOT NULL DEFAULT '',
  redirect_url TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT 'openid email profile',
  username_claim TEXT NOT NULL DEFAULT 'preferred_username',
  groups_claim TEXT NOT NULL DEFAULT 'groups',
  auto_provision INTEGER NOT NULL DEFAULT 0,
  default_role TEXT NOT NULL DEFAULT 'viewer',
  allowed_domains TEXT NOT NULL DEFAULT '',
  admin_groups TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  issuer TEXT NOT NULL,
  sub TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(provider, issuer, sub)
);
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  restored_at INTEGER NOT NULL DEFAULT 0,
  restored_by TEXT NOT NULL DEFAULT '',
  data BLOB NOT NULL
);
`

// ---------- users ----------

type User struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"display_name"`
	Status       string `json:"status"`
	PasswordHash string `json:"-"`
	CreatedAt    int64  `json:"created_at"`
}

// CreateUser inserts a user. Pass an already-hashed password.
func (s *Store) CreateUser(username, passwordHash, displayName string) (*User, error) {
	now := time.Now().Unix()
	res, err := s.db.Exec(`INSERT INTO users (username,password_hash,display_name,status,created_at)
		VALUES (?,?,?,?,?)`, username, passwordHash, displayName, "active", now)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	return s.GetUser(id)
}

// GetUser fetches a user by id.
func (s *Store) GetUser(id int64) (*User, error) {
	var u User
	err := s.db.QueryRow(`SELECT id,username,password_hash,display_name,status,created_at
		FROM users WHERE id=?`, id).Scan(&u.ID, &u.Username, &u.PasswordHash, &u.DisplayName, &u.Status, &u.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// GetUserByUsername fetches a user by username.
func (s *Store) GetUserByUsername(username string) (*User, error) {
	var u User
	err := s.db.QueryRow(`SELECT id,username,password_hash,display_name,status,created_at
		FROM users WHERE username=?`, username).Scan(&u.ID, &u.Username, &u.PasswordHash, &u.DisplayName, &u.Status, &u.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &u, nil
}

// ListUsers returns all users.
func (s *Store) ListUsers() ([]*User, error) {
	rows, err := s.db.Query(`SELECT id,username,display_name,status,created_at FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*User
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Status, &u.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, &u)
	}
	return out, rows.Err()
}

// UserCount returns the number of users.
func (s *Store) UserCount() (int, error) {
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

// UpdateUserPassword sets a new password hash.
func (s *Store) UpdateUserPassword(id int64, hash string) error {
	_, err := s.db.Exec(`UPDATE users SET password_hash=? WHERE id=?`, hash, id)
	return err
}

// SetUserStatus enables/disables a user and kills sessions when disabling.
func (s *Store) SetUserStatus(id int64, status string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE users SET status=? WHERE id=?`, status, id); err != nil {
		return err
	}
	if status != "active" {
		if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id=?`, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeleteUser removes a user (sessions and role grants cascade).
func (s *Store) DeleteUser(id int64) error {
	_, err := s.db.Exec(`DELETE FROM users WHERE id=?`, id)
	return err
}

// SetUserRoles replaces a user's role assignments. clusterID may be "" for global.
func (s *Store) SetUserRoles(userID int64, roleIDs []int64, clusterID string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if clusterID == "" {
		if _, err := tx.Exec(`DELETE FROM user_roles WHERE user_id=? AND cluster_id IS NULL`, userID); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(`DELETE FROM user_roles WHERE user_id=? AND cluster_id=?`, userID, clusterID); err != nil {
			return err
		}
	}
	for _, rid := range roleIDs {
		var err error
		if clusterID == "" {
			_, err = tx.Exec(`INSERT OR IGNORE INTO user_roles (user_id,role_id,cluster_id) VALUES (?,?,NULL)`, userID, rid)
		} else {
			_, err = tx.Exec(`INSERT OR IGNORE INTO user_roles (user_id,role_id,cluster_id) VALUES (?,?,?)`, userID, rid, clusterID)
		}
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

// ---------- sessions ----------

// HashToken returns the storage form of a session token.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// NewSessionToken generates a random session token and its hash.
func NewSessionToken() (token, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	token = hex.EncodeToString(b)
	return token, HashToken(token), nil
}

// CreateSession persists a session.
func (s *Store) CreateSession(tokenHash string, userID int64, ttl time.Duration, ip, ua string) error {
	_, err := s.db.Exec(`INSERT INTO sessions (token_hash,user_id,expires_at,ip,user_agent,created_at)
		VALUES (?,?,?,?,?,?)`, tokenHash, userID, time.Now().Add(ttl).Unix(), ip, ua, time.Now().Unix())
	return err
}

// SessionUser resolves a token hash to a user, or nil if invalid/expired.
func (s *Store) SessionUser(tokenHash string) (*User, error) {
	var u User
	var exp int64
	err := s.db.QueryRow(`SELECT u.id,u.username,u.password_hash,u.display_name,u.status,u.created_at,s.expires_at
		FROM sessions s JOIN users u ON u.id=s.user_id
		WHERE s.token_hash=?`, tokenHash).
		Scan(&u.ID, &u.Username, &u.PasswordHash, &u.DisplayName, &u.Status, &u.CreatedAt, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if exp < time.Now().Unix() || u.Status != "active" {
		return nil, nil
	}
	return &u, nil
}

// DeleteSession removes a session by token hash.
func (s *Store) DeleteSession(tokenHash string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash=?`, tokenHash)
	return err
}

// DeleteUserSessions removes all sessions for a user.
func (s *Store) DeleteUserSessions(userID int64) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE user_id=?`, userID)
	return err
}

// ---------- clusters ----------

type Cluster struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	NomadAddr   string `json:"nomad_addr"`
	Region      string `json:"region"`
	CaCert      string `json:"ca_cert,omitempty"`
	VerifyTLS   bool   `json:"verify_tls"`
	Token       string `json:"-"`
	Status      string `json:"status"`
	LastCheckAt int64  `json:"last_check_at"`
	CreatedAt   int64  `json:"created_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

const clusterCols = `id,name,description,nomad_addr,region,ca_cert,verify_tls,token,status,last_check_at,created_at,updated_at`

func scanCluster(s *Store, row interface{ Scan(...any) error }) (*Cluster, error) {
	var c Cluster
	var vtls int
	err := row.Scan(&c.ID, &c.Name, &c.Description, &c.NomadAddr, &c.Region, &c.CaCert,
		&vtls, &c.Token, &c.Status, &c.LastCheckAt, &c.CreatedAt, &c.UpdatedAt)
	c.VerifyTLS = vtls != 0
	if err != nil {
		return nil, err
	}
	if c.Token != "" {
		if pt, err := s.decryptToken(c.Token); err == nil {
			c.Token = pt
		}
	}
	return &c, nil
}

// CreateCluster inserts a cluster.
func (s *Store) CreateCluster(c *Cluster) error {
	now := time.Now().Unix()
	vtls := 0
	if c.VerifyTLS {
		vtls = 1
	}
	if c.ID == "" {
		c.ID = newID()
	}
	encTok, err := s.encryptToken(c.Token)
	if err != nil {
		return err
	}
	c.CreatedAt, c.UpdatedAt = now, now
	_, err = s.db.Exec(`INSERT INTO clusters (`+clusterCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
		c.ID, c.Name, c.Description, c.NomadAddr, c.Region, c.CaCert, vtls, encTok, c.Status, c.LastCheckAt, c.CreatedAt, c.UpdatedAt)
	return err
}

// GetCluster fetches a cluster by id.
func (s *Store) GetCluster(id string) (*Cluster, error) {
	return scanCluster(s, s.db.QueryRow(`SELECT `+clusterCols+` FROM clusters WHERE id=?`, id))
}

// ListClusters returns all clusters.
func (s *Store) ListClusters() ([]*Cluster, error) {
	rows, err := s.db.Query(`SELECT ` + clusterCols + ` FROM clusters ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Cluster
	for rows.Next() {
		c, err := scanCluster(s, rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// UpdateCluster writes mutable cluster fields.
func (s *Store) UpdateCluster(c *Cluster) error {
	vtls := 0
	if c.VerifyTLS {
		vtls = 1
	}
	encTok, err := s.encryptToken(c.Token)
	if err != nil {
		return err
	}
	c.UpdatedAt = time.Now().Unix()
	res, err := s.db.Exec(`UPDATE clusters SET name=?,description=?,nomad_addr=?,region=?,ca_cert=?,verify_tls=?,token=?,updated_at=? WHERE id=?`,
		c.Name, c.Description, c.NomadAddr, c.Region, c.CaCert, vtls, encTok, c.UpdatedAt, c.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return errors.New("cluster not found")
	}
	return nil
}

// SetClusterStatus records health check result.
func (s *Store) SetClusterStatus(id, status string, checkAt int64) error {
	_, err := s.db.Exec(`UPDATE clusters SET status=?,last_check_at=?,updated_at=? WHERE id=?`,
		status, checkAt, time.Now().Unix(), id)
	return err
}

// DeleteCluster removes a cluster.
func (s *Store) DeleteCluster(id string) error {
	_, err := s.db.Exec(`DELETE FROM clusters WHERE id=?`, id)
	return err
}

// ---------- roles / permissions / rbac ----------

type Role struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type Permission struct {
	ID       int64  `json:"id"`
	Resource string `json:"resource"`
	Action   string `json:"action"`
}

// SeedRBAC installs built-in permissions and roles if absent.
func (s *Store) SeedRBAC() error {
	perms := [][2]string{
		{"cluster", "read"}, {"cluster", "write"}, {"cluster", "delete"},
		{"job", "read"}, {"job", "write"}, {"job", "stop"}, {"job", "purge"}, {"job", "scale"}, {"job", "dispatch"},
		{"alloc", "read"}, {"alloc", "logs"}, {"alloc", "exec"}, {"alloc", "restart"}, {"alloc", "stop"}, {"alloc", "write"},
		{"node", "read"}, {"node", "drain"},
		{"deploy", "read"}, {"deploy", "write"}, {"deploy", "promote"}, {"deploy", "pause"}, {"deploy", "fail"},
		{"storage", "read"}, {"storage", "write"},
		{"acl", "read"}, {"acl", "write"},
		{"var", "read"}, {"var", "write"},
		{"ns", "read"}, {"ns", "write"},
		{"quota", "read"}, {"quota", "write"},
		{"sso", "read"}, {"sso", "write"},
		{"admin", "users"}, {"admin", "audit"}, {"admin", "*"},
		{"backup", "read"}, {"backup", "write"},
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	permID := map[string]int64{}
	for _, p := range perms {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO permissions (resource,action) VALUES (?,?)`, p[0], p[1]); err != nil {
			return err
		}
		var id int64
		if err := tx.QueryRow(`SELECT id FROM permissions WHERE resource=? AND action=?`, p[0], p[1]).Scan(&id); err != nil {
			return err
		}
		permID[p[0]+":"+p[1]] = id
	}
	roles := map[string][]string{
		"admin": {"cluster:read", "cluster:write", "cluster:delete", "admin:users", "admin:audit", "admin:*", "sso:read", "sso:write", "backup:read", "backup:write"},
		"operator": {"cluster:read", "cluster:write", "job:read", "job:write", "job:stop", "job:purge", "job:scale", "job:dispatch",
			"alloc:read", "alloc:logs", "alloc:exec", "alloc:restart", "alloc:stop", "alloc:write",
			"node:read", "node:drain", "deploy:read", "deploy:write", "deploy:promote", "deploy:pause", "deploy:fail",
			"storage:read", "storage:write", "acl:read", "acl:write", "var:read", "var:write",
			"ns:read", "ns:write", "quota:read", "quota:write"},
		"viewer": {"cluster:read", "job:read", "alloc:read", "alloc:logs", "node:read",
			"deploy:read", "storage:read", "acl:read", "var:read", "ns:read", "quota:read"},
	}
	for name, plist := range roles {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO roles (name,description) VALUES (?,?)`, name, name+" role"); err != nil {
			return err
		}
		var rid int64
		if err := tx.QueryRow(`SELECT id FROM roles WHERE name=?`, name).Scan(&rid); err != nil {
			return err
		}
		for _, pk := range plist {
			if pid, ok := permID[pk]; ok {
				if _, err := tx.Exec(`INSERT OR IGNORE INTO role_permissions (role_id,permission_id) VALUES (?,?)`, rid, pid); err != nil {
					return err
				}
			}
		}
	}
	return tx.Commit()
}

// ListRoles returns all roles with their permissions.
func (s *Store) ListRoles() ([]*Role, error) {
	rows, err := s.db.Query(`SELECT id,name,description FROM roles ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Role
	for rows.Next() {
		var r Role
		if err := rows.Scan(&r.ID, &r.Name, &r.Description); err != nil {
			return nil, err
		}
		out = append(out, &r)
	}
	return out, rows.Err()
}

// RoleID resolves a role name to id.
func (s *Store) RoleID(name string) (int64, error) {
	var id int64
	err := s.db.QueryRow(`SELECT id FROM roles WHERE name=?`, name).Scan(&id)
	return id, err
}

// UserHasPermission reports whether userID has resource:action, either via a
// global role or a role scoped to clusterID.
func (s *Store) UserHasPermission(userID int64, clusterID, resource, action string) (bool, error) {
	// admin:* and resource:* wildcards, global or cluster-scoped
	var n int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM user_roles ur
		JOIN role_permissions rp ON rp.role_id=ur.role_id
		JOIN permissions p ON p.id=rp.permission_id
		WHERE ur.user_id=? AND (ur.cluster_id IS NULL OR ur.cluster_id=?)
		AND ((p.resource=? AND p.action=?) OR (p.resource=? AND p.action='*')
		     OR (p.resource='admin' AND p.action='*'))`,
		userID, clusterID, resource, action, resource).Scan(&n)
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// UserPermissions returns all permission keys ("resource:action") for a user.
func (s *Store) UserPermissions(userID int64, clusterID string) (map[string]bool, error) {
	rows, err := s.db.Query(`SELECT DISTINCT p.resource||':'||p.action FROM user_roles ur
		JOIN role_permissions rp ON rp.role_id=ur.role_id
		JOIN permissions p ON p.id=rp.permission_id
		WHERE ur.user_id=? AND (ur.cluster_id IS NULL OR ur.cluster_id=?)`, userID, clusterID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out[k] = true
	}
	return out, rows.Err()
}

// AssignRoleToUser grants a role (clusterID "" = global).
func (s *Store) AssignRoleToUser(userID, roleID int64, clusterID string) error {
	if clusterID == "" {
		_, err := s.db.Exec(`INSERT INTO user_roles (user_id,role_id,cluster_id)
			SELECT ?,?,NULL WHERE NOT EXISTS (
				SELECT 1 FROM user_roles WHERE user_id=? AND role_id=? AND cluster_id IS NULL)`,
			userID, roleID, userID, roleID)
		return err
	}
	_, err := s.db.Exec(`INSERT INTO user_roles (user_id,role_id,cluster_id)
		SELECT ?,?,? WHERE NOT EXISTS (
			SELECT 1 FROM user_roles WHERE user_id=? AND role_id=? AND cluster_id=?)`,
		userID, roleID, clusterID, userID, roleID, clusterID)
	return err
}

// UserRoleNames returns global role names assigned to a user.
func (s *Store) UserRoleNames(userID int64) ([]string, error) {
	rows, err := s.db.Query(`SELECT r.name FROM user_roles ur
		JOIN roles r ON r.id=ur.role_id
		WHERE ur.user_id=? AND ur.cluster_id IS NULL ORDER BY r.name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// RoleAssignment is one user→role grant, optionally cluster-scoped.
type RoleAssignment struct {
	RoleName  string `json:"role"`
	ClusterID string `json:"cluster_id,omitempty"`
}

// UserRoleAssignments returns all role grants for a user.
func (s *Store) UserRoleAssignments(userID int64) ([]RoleAssignment, error) {
	rows, err := s.db.Query(`SELECT r.name, COALESCE(ur.cluster_id,'') FROM user_roles ur
		JOIN roles r ON r.id=ur.role_id
		WHERE ur.user_id=? ORDER BY ur.cluster_id, r.name`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RoleAssignment
	for rows.Next() {
		var a RoleAssignment
		if err := rows.Scan(&a.RoleName, &a.ClusterID); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ---------- audit ----------

// AddAudit appends an audit record.
func (s *Store) AddAudit(userID int64, username, clusterID, action, method, path string, status int, detail, ip string) error {
	_, err := s.db.Exec(`INSERT INTO audit_logs (user_id,username,cluster_id,action,method,path,status_code,detail,ip,created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`,
		userID, username, clusterID, action, method, path, status, detail, ip, time.Now().Unix())
	return err
}

// AuditEntry is one audit log row.
type AuditEntry struct {
	ID         int64  `json:"id"`
	UserID     int64  `json:"user_id"`
	Username   string `json:"username"`
	ClusterID  string `json:"cluster_id"`
	Action     string `json:"action"`
	Method     string `json:"method"`
	Path       string `json:"path"`
	StatusCode int    `json:"status_code"`
	Detail     string `json:"detail"`
	IP         string `json:"ip"`
	CreatedAt  int64  `json:"created_at"`
}

// ListAudit returns recent audit entries, optionally filtered by cluster.
func (s *Store) ListAudit(clusterID string, limit int) ([]*AuditEntry, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	var rows *sql.Rows
	var err error
	if clusterID == "" {
		rows, err = s.db.Query(`SELECT id,user_id,username,cluster_id,action,method,path,status_code,detail,ip,created_at
			FROM audit_logs ORDER BY id DESC LIMIT ?`, limit)
	} else {
		rows, err = s.db.Query(`SELECT id,user_id,username,cluster_id,action,method,path,status_code,detail,ip,created_at
			FROM audit_logs WHERE cluster_id=? ORDER BY id DESC LIMIT ?`, clusterID, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*AuditEntry
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.UserID, &e.Username, &e.ClusterID, &e.Action, &e.Method, &e.Path,
			&e.StatusCode, &e.Detail, &e.IP, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, &e)
	}
	return out, rows.Err()
}

// newID generates a short random id for clusters.
func newID() string {
	b := make([]byte, 8)
	rand.Read(b)
	return hex.EncodeToString(b)
}
