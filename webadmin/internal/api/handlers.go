// Package api wires HTTP handlers for webadmin.
package api

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/hashicorp/nomad/webadmin/internal/audit"
	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/nomad"
	"github.com/hashicorp/nomad/webadmin/internal/store"
)

// Handler holds dependencies for HTTP handlers.
type Handler struct {
	Store  *store.Store
	Auth   *auth.Service
	Audit  *audit.Logger
	Config Config
}

// Config controls server-level options.
type Config struct {
	AdminPassword string // bootstrap password for the initial admin user
	BaseURL       string // external base URL for OIDC redirects; "" = derive from request
	TrustProxy    bool   // trust X-Forwarded-For/X-Real-IP from a fronting proxy
}

type ctxKey int

const ctxPerms ctxKey = iota

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

// ---------- auth ----------

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	token, u, err := h.Auth.Login(req.Username, req.Password, h.clientIP(r), r.UserAgent())
	if err != nil {
		if errors.Is(err, auth.ErrRateLimited) {
			h.Audit.Record(r, "", "auth.login.ratelimited", http.StatusTooManyRequests, req.Username)
			writeErr(w, http.StatusTooManyRequests, "too many failed attempts, try again later")
			return
		}
		h.Audit.Record(r, "", "auth.login.fail", http.StatusUnauthorized, req.Username)
		writeErr(w, http.StatusUnauthorized, "invalid username or password")
		return
	}
	h.Auth.SetCookie(w, token)
	h.Audit.Record(r, "", "auth.login", http.StatusOK, u.Username)
	writeJSON(w, http.StatusOK, map[string]any{"user": publicUser(u)})
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(auth.SessionCookie); err == nil {
		h.Auth.Logout(c.Value)
	}
	auth.ClearCookie(w)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	u := auth.UserFrom(r.Context())
	perms := map[string]bool{}
	if u != nil {
		// Effective permissions for the requested cluster scope: global roles
		// plus roles assigned to this cluster (mirrors proxyPerm checks).
		p, err := h.Store.UserPermissions(u.ID, r.URL.Query().Get("cluster_id"))
		if err == nil {
			perms = p
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": publicUser(u), "permissions": perms})
}

func publicUser(u *store.User) any {
	if u == nil {
		return nil
	}
	return map[string]any{
		"id": u.ID, "username": u.Username, "display_name": u.DisplayName,
		"status": u.Status, "created_at": u.CreatedAt,
	}
}

// ---------- users (admin) ----------

func (h *Handler) listUsers(w http.ResponseWriter, r *http.Request) {
	users, err := h.Store.ListUsers()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	out := make([]any, 0, len(users))
	for _, u := range users {
		assigns, _ := h.Store.UserRoleAssignments(u.ID)
		out = append(out, map[string]any{
			"id": u.ID, "username": u.Username, "display_name": u.DisplayName,
			"status": u.Status, "created_at": u.CreatedAt, "role_assignments": assigns,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *Handler) createUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string   `json:"username"`
		Password    string   `json:"password"`
		DisplayName string   `json:"display_name"`
		Roles       []string `json:"roles"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Username == "" || req.Password == "" {
		writeErr(w, http.StatusBadRequest, "username and password required")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	u, err := h.Store.CreateUser(req.Username, hash, req.DisplayName)
	if err != nil {
		writeErr(w, http.StatusConflict, "username exists or invalid: "+err.Error())
		return
	}
	for _, rn := range req.Roles {
		if rid, err := h.Store.RoleID(rn); err == nil {
			_ = h.Store.AssignRoleToUser(u.ID, rid, "")
		}
	}
	h.Audit.Record(r, "", "user.create", http.StatusOK, req.Username)
	writeJSON(w, http.StatusCreated, publicUser(u))
}

func (h *Handler) deleteUser(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "uid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid user id")
		return
	}
	// Prevent deleting yourself.
	if me := auth.UserFrom(r.Context()); me != nil && me.ID == id {
		writeErr(w, http.StatusBadRequest, "cannot delete yourself")
		return
	}
	if err := h.Store.DeleteUser(id); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, "", "user.delete", http.StatusOK, chi.URLParam(r, "uid"))
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (h *Handler) setUserStatus(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "uid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid user id")
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || (req.Status != "active" && req.Status != "disabled") {
		writeErr(w, http.StatusBadRequest, "status must be active or disabled")
		return
	}
	if err := h.Store.SetUserStatus(id, req.Status); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, "", "user.status", http.StatusOK, req.Status)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Handler) setUserRoles(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "uid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "invalid user id")
		return
	}
	var req struct {
		Roles     []string `json:"roles"`
		ClusterID string   `json:"cluster_id"` // "" = global roles
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.ClusterID != "" {
		if _, err := h.Store.GetCluster(req.ClusterID); err != nil {
			writeErr(w, http.StatusBadRequest, "unknown cluster: "+req.ClusterID)
			return
		}
	}
	var rids []int64
	for _, rn := range req.Roles {
		rid, err := h.Store.RoleID(rn)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "unknown role: "+rn)
			return
		}
		rids = append(rids, rid)
	}
	if err := h.Store.SetUserRoles(id, rids, req.ClusterID); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, req.ClusterID, "user.roles", http.StatusOK, req.ClusterID+":"+strings.Join(req.Roles, ","))
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// ---------- clusters ----------

func (h *Handler) listClusters(w http.ResponseWriter, r *http.Request) {
	clusters, err := h.Store.ListClusters()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	// Never leak tokens.
	out := make([]map[string]any, 0, len(clusters))
	for _, c := range clusters {
		out = append(out, clusterPublic(c))
	}
	writeJSON(w, http.StatusOK, out)
}

func clusterPublic(c *store.Cluster) map[string]any {
	return map[string]any{
		"id": c.ID, "name": c.Name, "description": c.Description,
		"nomad_addr": c.NomadAddr, "region": c.Region,
		"verify_tls": c.VerifyTLS, "has_token": c.Token != "",
		"status": c.Status, "last_check_at": c.LastCheckAt,
		"created_at": c.CreatedAt, "updated_at": c.UpdatedAt,
	}
}

func (h *Handler) getCluster(w http.ResponseWriter, r *http.Request) {
	c, err := h.Store.GetCluster(chi.URLParam(r, "cid"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "cluster not found")
		return
	}
	writeJSON(w, http.StatusOK, clusterPublic(c))
}

func (h *Handler) createCluster(w http.ResponseWriter, r *http.Request) {
	var req store.Cluster
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	if req.Name == "" || req.NomadAddr == "" {
		writeErr(w, http.StatusBadRequest, "name and nomad_addr required")
		return
	}
	if err := h.Store.CreateCluster(&req); err != nil {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	h.Audit.Record(r, req.ID, "cluster.create", http.StatusOK, req.Name)
	writeJSON(w, http.StatusCreated, clusterPublic(&req))
}

func (h *Handler) updateCluster(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "cid")
	c, err := h.Store.GetCluster(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "cluster not found")
		return
	}
	var req store.Cluster
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	// Token: empty string means keep existing.
	if req.Token == "" {
		req.Token = c.Token
	}
	req.ID = id
	req.CreatedAt = c.CreatedAt
	if err := h.Store.UpdateCluster(&req); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	updated, _ := h.Store.GetCluster(id)
	h.Audit.Record(r, id, "cluster.update", http.StatusOK, req.Name)
	writeJSON(w, http.StatusOK, clusterPublic(updated))
}

func (h *Handler) deleteCluster(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "cid")
	c, err := h.Store.GetCluster(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "cluster not found")
		return
	}
	if err := h.Store.DeleteCluster(id); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, id, "cluster.delete", http.StatusOK, c.Name)
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (h *Handler) clusterHealth(w http.ResponseWriter, r *http.Request) {
	c, err := h.Store.GetCluster(chi.URLParam(r, "cid"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "cluster not found")
		return
	}
	info, err := nomad.Health(c)
	status := "up"
	if err != nil {
		status = "down"
	}
	_ = h.Store.SetClusterStatus(c.ID, status, time.Now().Unix())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"status": "down", "error": err.Error(), "addr": c.NomadAddr})
		return
	}
	info["status"] = "up"
	writeJSON(w, http.StatusOK, info)
}

func (h *Handler) listAudit(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	cid := r.URL.Query().Get("cluster_id")
	entries, err := h.Store.ListAudit(cid, limit)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if entries == nil {
		entries = []*store.AuditEntry{}
	}
	writeJSON(w, http.StatusOK, entries)
}

// clientIP resolves the caller IP. Forwarded headers are only honored when a
// trusted proxy is configured — otherwise any client could spoof its IP and
// defeat the login rate limiter and audit trail.
func (h *Handler) clientIP(r *http.Request) string {
	if h.Config.TrustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			if i := strings.IndexByte(xff, ','); i >= 0 {
				return strings.TrimSpace(xff[:i])
			}
			return strings.TrimSpace(xff)
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

var _ = chi.URLParam
