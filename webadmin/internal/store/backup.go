package store

import (
	"bytes"
	"compress/gzip"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"
)

// SnapshotSchemaVersion is the current backup format version. Restore rejects
// snapshots written by a newer version.
const SnapshotSchemaVersion = 1

// Backup is the metadata of a stored snapshot.
type Backup struct {
	ID         string `json:"id"`
	Filename   string `json:"filename"`
	Note       string `json:"note"`
	Size       int64  `json:"size"`
	Checksum   string `json:"checksum"`
	CreatedBy  string `json:"created_by"`
	CreatedAt  int64  `json:"created_at"`
	RestoredAt int64  `json:"restored_at"`
	RestoredBy string `json:"restored_by"`
}

// userSnapshot carries the password hash (User.PasswordHash is json:"-").
type userSnapshot struct {
	User
	PasswordHash string `json:"password_hash"`
}

// clusterSnapshot carries the token (Cluster.Token is json:"-").
type clusterSnapshot struct {
	Cluster
	Token string `json:"token"`
}

// oidcSnapshot carries the decrypted client secret (OIDCConfig.ClientSecret is json:"-").
type oidcSnapshot struct {
	OIDCConfig
	ClientSecret string `json:"client_secret"`
}

type rolePermSnapshot struct {
	RoleID       int64 `json:"role_id"`
	PermissionID int64 `json:"permission_id"`
}

type userRoleSnapshot struct {
	UserID    int64  `json:"user_id"`
	RoleID    int64  `json:"role_id"`
	ClusterID string `json:"cluster_id"` // "" = global (NULL in DB)
}

type identitySnapshot struct {
	Provider  string `json:"provider"`
	Issuer    string `json:"issuer"`
	Sub       string `json:"sub"`
	UserID    int64  `json:"user_id"`
	Email     string `json:"email"`
	CreatedAt int64  `json:"created_at"`
}

// snapshot is the serialized platform configuration. Sessions and audit logs
// are intentionally excluded: sessions are cleared on restore, audit history
// is append-only and stays with the live DB.
type snapshot struct {
	SchemaVersion int                `json:"schema_version"`
	CreatedAt     int64              `json:"created_at"`
	Users         []*userSnapshot    `json:"users"`
	Clusters      []*clusterSnapshot `json:"clusters"`
	Roles         []*Role            `json:"roles"`
	Permissions   []*Permission      `json:"permissions"`
	RolePerms     []rolePermSnapshot `json:"role_permissions"`
	UserRoles     []userRoleSnapshot `json:"user_roles"`
	OIDC          *oidcSnapshot      `json:"oidc_config,omitempty"`
	Identities    []identitySnapshot `json:"user_identities"`
}

const backupCols = `id,filename,note,size,checksum,created_by,created_at,restored_at,restored_by,data`

// ---------- blob encryption (AES-GCM with the store key) ----------

func (s *Store) encryptBlob(plain []byte) ([]byte, error) {
	block, err := aes.NewCipher(s.tokenKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plain, nil), nil
}

func (s *Store) decryptBlob(blob []byte) ([]byte, error) {
	block, err := aes.NewCipher(s.tokenKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(blob) < gcm.NonceSize() {
		return nil, errors.New("backup ciphertext too short")
	}
	pt, err := gcm.Open(nil, blob[:gcm.NonceSize()], blob[gcm.NonceSize():], nil)
	if err != nil {
		return nil, err
	}
	return pt, nil
}

// ---------- snapshot build / parse ----------

// buildSnapshot serializes the platform configuration inside a single read
// transaction so concurrent writes cannot produce a torn (unrestorable)
// snapshot — WAL mode gives every statement in the tx the same view.
func (s *Store) buildSnapshot() ([]byte, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	q := func(query string) (*sql.Rows, error) { return tx.Query(query) }

	snap := snapshot{SchemaVersion: SnapshotSchemaVersion, CreatedAt: time.Now().Unix()}

	rows, err := q(`SELECT id,username,password_hash,display_name,status,created_at FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var u userSnapshot
		if err := rows.Scan(&u.ID, &u.Username, &u.PasswordHash, &u.DisplayName, &u.Status, &u.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Users = append(snap.Users, &u)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	crows, err := q(`SELECT ` + clusterCols + ` FROM clusters ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		c, err := scanCluster(s, crows)
		if err != nil {
			crows.Close()
			return nil, err
		}
		snap.Clusters = append(snap.Clusters, &clusterSnapshot{Cluster: *c, Token: c.Token})
	}
	crows.Close()
	if err := crows.Err(); err != nil {
		return nil, err
	}

	if snap.Roles, err = listRolesTx(tx); err != nil {
		return nil, err
	}

	prows, err := q(`SELECT id,resource,action FROM permissions ORDER BY id`)
	if err != nil {
		return nil, err
	}
	for prows.Next() {
		var p Permission
		if err := prows.Scan(&p.ID, &p.Resource, &p.Action); err != nil {
			prows.Close()
			return nil, err
		}
		snap.Permissions = append(snap.Permissions, &p)
	}
	prows.Close()
	if err := prows.Err(); err != nil {
		return nil, err
	}

	rprows, err := q(`SELECT role_id,permission_id FROM role_permissions ORDER BY role_id,permission_id`)
	if err != nil {
		return nil, err
	}
	for rprows.Next() {
		var rp rolePermSnapshot
		if err := rprows.Scan(&rp.RoleID, &rp.PermissionID); err != nil {
			rprows.Close()
			return nil, err
		}
		snap.RolePerms = append(snap.RolePerms, rp)
	}
	rprows.Close()
	if err := rprows.Err(); err != nil {
		return nil, err
	}

	urrows, err := q(`SELECT user_id,role_id,COALESCE(cluster_id,'') FROM user_roles ORDER BY user_id,role_id,cluster_id`)
	if err != nil {
		return nil, err
	}
	for urrows.Next() {
		var ur userRoleSnapshot
		if err := urrows.Scan(&ur.UserID, &ur.RoleID, &ur.ClusterID); err != nil {
			urrows.Close()
			return nil, err
		}
		snap.UserRoles = append(snap.UserRoles, ur)
	}
	urrows.Close()
	if err := urrows.Err(); err != nil {
		return nil, err
	}

	if cfg, err := s.getOIDCConfigTx(tx); err == nil && cfg.Issuer != "" {
		snap.OIDC = &oidcSnapshot{OIDCConfig: *cfg, ClientSecret: cfg.ClientSecret}
	} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	irows, err := q(`SELECT provider,issuer,sub,user_id,email,created_at FROM user_identities ORDER BY id`)
	if err != nil {
		return nil, err
	}
	for irows.Next() {
		var id identitySnapshot
		if err := irows.Scan(&id.Provider, &id.Issuer, &id.Sub, &id.UserID, &id.Email, &id.CreatedAt); err != nil {
			irows.Close()
			return nil, err
		}
		snap.Identities = append(snap.Identities, id)
	}
	irows.Close()
	if err := irows.Err(); err != nil {
		return nil, err
	}

	raw, err := json.Marshal(snap)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return raw, nil
}

func listRolesTx(tx *sql.Tx) ([]*Role, error) {
	rows, err := tx.Query(`SELECT id,name,description FROM roles ORDER BY id`)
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

func parseSnapshot(raw []byte) (*snapshot, error) {
	var snap snapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return nil, fmt.Errorf("snapshot decode: %w", err)
	}
	if snap.SchemaVersion != SnapshotSchemaVersion {
		return nil, fmt.Errorf("unsupported snapshot version %d (want %d)", snap.SchemaVersion, SnapshotSchemaVersion)
	}
	return &snap, nil
}

// ---------- backups CRUD ----------

// CreateBackup serializes the platform configuration, encrypts and stores it.
func (s *Store) CreateBackup(note, createdBy string) (*Backup, error) {
	raw, err := s.buildSnapshot()
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write(raw); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	plain := buf.Bytes()

	blob, err := s.encryptBlob(plain)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(plain)
	b := &Backup{
		ID: newID(), Filename: "webadmin-backup-" + newID() + ".json.gz",
		Note: note, Size: int64(len(blob)), Checksum: hex.EncodeToString(sum[:]),
		CreatedBy: createdBy, CreatedAt: time.Now().Unix(),
	}
	_, err = s.db.Exec(`INSERT INTO backups (`+backupCols+`) VALUES (?,?,?,?,?,?,?,?,?,?)`,
		b.ID, b.Filename, b.Note, b.Size, b.Checksum, b.CreatedBy, b.CreatedAt, 0, "", blob)
	if err != nil {
		return nil, err
	}
	return b, nil
}

func scanBackupMeta(row interface{ Scan(...any) error }) (*Backup, error) {
	var b Backup
	err := row.Scan(&b.ID, &b.Filename, &b.Note, &b.Size, &b.Checksum, &b.CreatedBy, &b.CreatedAt, &b.RestoredAt, &b.RestoredBy)
	return &b, err
}

// ListBackups returns snapshot metadata, newest first.
func (s *Store) ListBackups() ([]*Backup, error) {
	rows, err := s.db.Query(`SELECT id,filename,note,size,checksum,created_by,created_at,restored_at,restored_by FROM backups ORDER BY created_at DESC, id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Backup
	for rows.Next() {
		b, err := scanBackupMeta(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (s *Store) getBackup(id string) (*Backup, []byte, error) {
	var b Backup
	var blob []byte
	err := s.db.QueryRow(`SELECT `+backupCols+` FROM backups WHERE id=?`, id).
		Scan(&b.ID, &b.Filename, &b.Note, &b.Size, &b.Checksum, &b.CreatedBy, &b.CreatedAt,
			&b.RestoredAt, &b.RestoredBy, &blob)
	if err != nil {
		return nil, nil, err
	}
	return &b, blob, nil
}

// GetBackupData returns the decrypted (gzipped) snapshot bytes for download or restore.
func (s *Store) GetBackupData(id string) ([]byte, *Backup, error) {
	b, blob, err := s.getBackup(id)
	if err != nil {
		return nil, nil, err
	}
	plain, err := s.decryptBlob(blob)
	if err != nil {
		return nil, nil, fmt.Errorf("backup %s decrypt: %w", id, err)
	}
	return plain, b, nil
}

// DeleteBackup removes a stored snapshot.
func (s *Store) DeleteBackup(id string) error {
	_, err := s.db.Exec(`DELETE FROM backups WHERE id=?`, id)
	return err
}

// RestoreBackup validates and applies a snapshot: the configuration tables are
// replaced wholesale inside one transaction, sessions are cleared (all users
// must sign in again), and the backup row is marked restored.
func (s *Store) RestoreBackup(id, restoredBy string) (*Backup, error) {
	b, blob, err := s.getBackup(id)
	if err != nil {
		return nil, err
	}
	plain, err := s.decryptBlob(blob)
	if err != nil {
		return nil, fmt.Errorf("backup %s decrypt: %w", id, err)
	}
	sum := sha256.Sum256(plain)
	if hex.EncodeToString(sum[:]) != b.Checksum {
		return nil, errors.New("checksum mismatch: snapshot corrupted or altered")
	}
	zr, err := gzip.NewReader(bytes.NewReader(plain))
	if err != nil {
		return nil, fmt.Errorf("backup %s gunzip: %w", id, err)
	}
	raw, err := io.ReadAll(zr)
	_ = zr.Close()
	if err != nil {
		return nil, fmt.Errorf("backup %s read: %w", id, err)
	}
	snap, err := parseSnapshot(raw)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// Wipe children first (FKs cascade, but be explicit). Sessions and audit
	// logs are cleared/kept respectively — audit is append-only.
	for _, t := range []string{"user_roles", "role_permissions", "user_identities", "users", "roles", "permissions", "clusters", "oidc_config", "sessions"} {
		if _, err := tx.Exec(`DELETE FROM ` + t); err != nil {
			return nil, fmt.Errorf("wipe %s: %w", t, err)
		}
	}

	for _, p := range snap.Permissions {
		if _, err := tx.Exec(`INSERT INTO permissions (id,resource,action) VALUES (?,?,?)`, p.ID, p.Resource, p.Action); err != nil {
			return nil, err
		}
	}
	for _, r := range snap.Roles {
		if _, err := tx.Exec(`INSERT INTO roles (id,name,description) VALUES (?,?,?)`, r.ID, r.Name, r.Description); err != nil {
			return nil, err
		}
	}
	for _, rp := range snap.RolePerms {
		if _, err := tx.Exec(`INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)`, rp.RoleID, rp.PermissionID); err != nil {
			return nil, err
		}
	}
	for _, u := range snap.Users {
		if _, err := tx.Exec(`INSERT INTO users (id,username,password_hash,display_name,status,created_at) VALUES (?,?,?,?,?,?)`,
			u.ID, u.Username, u.PasswordHash, u.DisplayName, u.Status, u.CreatedAt); err != nil {
			return nil, err
		}
	}
	for _, c := range snap.Clusters {
		encTok, err := s.encryptToken(c.Token)
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`INSERT INTO clusters (`+clusterCols+`) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			c.ID, c.Name, c.Description, c.NomadAddr, c.Region, c.CaCert, boolInt(c.VerifyTLS),
			encTok, c.Status, c.LastCheckAt, c.CreatedAt, c.UpdatedAt); err != nil {
			return nil, err
		}
	}
	for _, ur := range snap.UserRoles {
		var cid any
		if ur.ClusterID != "" {
			cid = ur.ClusterID
		}
		if _, err := tx.Exec(`INSERT INTO user_roles (user_id,role_id,cluster_id) VALUES (?,?,?)`, ur.UserID, ur.RoleID, cid); err != nil {
			return nil, err
		}
	}
	for _, idn := range snap.Identities {
		if _, err := tx.Exec(`INSERT INTO user_identities (provider,issuer,sub,user_id,email,created_at) VALUES (?,?,?,?,?,?)`,
			idn.Provider, idn.Issuer, idn.Sub, idn.UserID, idn.Email, idn.CreatedAt); err != nil {
			return nil, err
		}
	}
	if snap.OIDC != nil {
		enc, err := s.encryptToken(snap.OIDC.ClientSecret)
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`INSERT INTO oidc_config (id,enabled,issuer,client_id,client_secret,redirect_url,scopes,username_claim,groups_claim,auto_provision,default_role,allowed_domains,admin_groups,updated_at)
			VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			boolInt(snap.OIDC.Enabled), snap.OIDC.Issuer, snap.OIDC.ClientID, enc,
			snap.OIDC.RedirectURL, snap.OIDC.Scopes, snap.OIDC.UsernameClaim, snap.OIDC.GroupsClaim,
			boolInt(snap.OIDC.AutoProvision), snap.OIDC.DefaultRole, snap.OIDC.AllowedDomains,
			snap.OIDC.AdminGroups, snap.OIDC.UpdatedAt); err != nil {
			return nil, err
		}
	}

	now := time.Now().Unix()
	if _, err := tx.Exec(`UPDATE backups SET restored_at=?, restored_by=? WHERE id=?`, now, restoredBy, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	b.RestoredAt, b.RestoredBy = now, restoredBy
	return b, nil
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
