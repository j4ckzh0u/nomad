package api

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/nomad"
)

// NewRouter builds the full HTTP router.
func (h *Handler) NewRouter() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(h.Auth.Middleware)

	r.Route("/api/v1", func(r chi.Router) {
		r.Post("/auth/login", h.login)
		r.Post("/auth/logout", h.logout)
		r.Get("/auth/me", h.me) // public: returns user:null when unauthenticated
		r.Get("/auth/oidc/enabled", h.oidcEnabled)
		r.Get("/auth/oidc/login", h.oidcLogin)
		r.Get("/auth/oidc/callback", h.oidcCallback)

		r.Group(func(r chi.Router) {
			r.Use(auth.RequireAuth)

			r.Get("/audit", auth.RequirePerm(h.Store, "admin", "audit")(http.HandlerFunc(h.listAudit)).ServeHTTP)

			// User administration.
			r.With(auth.RequirePerm(h.Store, "admin", "users")).Get("/users", h.listUsers)
			r.With(auth.RequirePerm(h.Store, "admin", "users")).Post("/users", h.createUser)
			r.With(auth.RequirePerm(h.Store, "admin", "users")).Delete("/users/{uid}", h.deleteUser)
			r.With(auth.RequirePerm(h.Store, "admin", "users")).Put("/users/{uid}/status", h.setUserStatus)
			r.With(auth.RequirePerm(h.Store, "admin", "users")).Put("/users/{uid}/roles", h.setUserRoles)

			// Roles (read for all authenticated users).
			r.Get("/roles", h.listRoles)

			// SSO / OIDC provider configuration.
			r.With(auth.RequirePerm(h.Store, "sso", "read")).Get("/sso/oidc", h.getOIDCConfig)
			r.With(auth.RequirePerm(h.Store, "sso", "write")).Put("/sso/oidc", h.putOIDCConfig)
			r.With(auth.RequirePerm(h.Store, "sso", "write")).Post("/sso/oidc/test", h.testOIDC)

			// Platform backup / restore.
			r.With(auth.RequirePerm(h.Store, "backup", "read")).Get("/backups", h.listBackups)
			r.With(auth.RequirePerm(h.Store, "backup", "write")).Post("/backups", h.createBackup)
			// Download contains secrets (password hashes, tokens) — treat as write.
			r.With(auth.RequirePerm(h.Store, "backup", "write")).Get("/backups/{bid}/download", h.downloadBackup)
			r.With(auth.RequirePerm(h.Store, "backup", "write")).Post("/backups/{bid}/restore", h.restoreBackup)
			r.With(auth.RequirePerm(h.Store, "backup", "write")).Delete("/backups/{bid}", h.deleteBackup)

			// Cluster registry.
			r.Get("/clusters", h.listClusters)
			r.With(auth.RequirePerm(h.Store, "cluster", "write")).Post("/clusters", h.createCluster)

			r.Route("/clusters/{cid}", func(r chi.Router) {
				r.Get("/", h.getCluster)
				r.With(auth.RequirePerm(h.Store, "cluster", "write")).Put("/", h.updateCluster)
				r.With(auth.RequirePerm(h.Store, "cluster", "delete")).Delete("/", h.deleteCluster)
				r.With(auth.RequirePerm(h.Store, "cluster", "read")).Get("/health", h.clusterHealth)

				// Generic reverse proxy to the cluster's Nomad API.
				r.With(h.proxyPerm).Handle("/proxy/v1/*", h.clusterProxy())
			})
		})
	})

	return r
}

func (h *Handler) listRoles(w http.ResponseWriter, r *http.Request) {
	roles, err := h.Store.ListRoles()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, roles)
}

// proxyPerm maps the proxied Nomad path + HTTP method to a platform permission.
func (h *Handler) proxyPerm(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u := auth.UserFrom(r.Context())
		cid := chi.URLParam(r, "cid")
		resource, action := permForPath(r.Method, proxyPath(r), r.URL.RawQuery)
		ok, err := h.Store.UserHasPermission(u.ID, cid, resource, action)
		if err != nil || !ok {
			h.Audit.Record(r, cid, "proxy.deny", http.StatusForbidden, resource+":"+action)
			writeErr(w, http.StatusForbidden, "forbidden: missing "+resource+":"+action)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// proxyPath extracts the Nomad-side path from /proxy/v1/... requests.
func proxyPath(r *http.Request) string {
	// chi leaves the wildcard in r.URL.Path; strip the platform prefix.
	p := r.URL.Path
	if i := strings.Index(p, "/proxy/"); i >= 0 {
		return p[i+len("/proxy"):]
	}
	return p
}

// permForPath maps a Nomad API path to (resource, action).
// rawQuery is retained for signature compatibility.
func permForPath(method, path, rawQuery string) (string, string) {
	action := "read"
	if method != http.MethodGet && method != http.MethodHead {
		action = "write"
	}
	seg := strings.TrimPrefix(path, "/v1/")
	head := strings.SplitN(seg, "/", 2)[0]
	switch head {
	case "jobs", "job", "validate":
		if method == http.MethodDelete {
			if purge, err := strconv.ParseBool(queryValue(rawQuery, "purge")); err == nil && purge {
				return "job", "purge"
			}
		}
		switch lastSeg(path) {
		case "stop":
			return "job", "stop"
		case "scale":
			return "job", "scale"
		case "dispatch":
			return "job", "dispatch"
		case "force":
			if strings.Contains(path, "/periodic/force") {
				return "job", "dispatch"
			}
		}
		return "job", action
	case "allocations", "allocation":
		if lastSeg(path) == "stop" {
			return "alloc", "stop"
		}
		return "alloc", action
	case "client": // fs/logs, exec, gc — allocation-scoped operations
		if strings.Contains(path, "/fs/logs") {
			return "alloc", "logs"
		}
		if strings.HasSuffix(path, "/exec") {
			return "alloc", "exec"
		}
		if strings.HasSuffix(path, "/restart") {
			return "alloc", "restart"
		}
		if strings.HasSuffix(path, "/signal") || strings.HasSuffix(path, "/pause") {
			return "alloc", "write"
		}
		return "alloc", action
	case "nodes", "node":
		if strings.Contains(path, "/drain") {
			return "node", "drain"
		}
		return "node", action
	case "deployments", "deployment":
		switch lastSeg(path) {
		case "promote":
			return "deploy", "promote"
		case "pause":
			return "deploy", "pause"
		case "fail":
			return "deploy", "fail"
		case "unblock":
			return "deploy", "write"
		}
		return "deploy", action
	case "namespaces", "namespace":
		return "ns", action
	case "quotas", "quota":
		return "quota", action
	case "vars", "var":
		return "var", action
	case "acl":
		return "acl", action
	case "volumes", "volume", "plugins", "csi", "host-volumes", "volume-claims":
		return "storage", action
	default:
		// agent, status, operator, sentinel, system, regions, search,
		// metrics, queue, evaluations, services, event, scaling, etc.
		return "cluster", action
	}
}

func lastSeg(path string) string {
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) == 0 {
		return ""
	}
	return parts[len(parts)-1]
}

// queryValue extracts one key from a raw query string using standard URL
// parsing (values in keys, e.g. "x=purge=true", must not match).
func queryValue(rawQuery, key string) string {
	if q, err := url.ParseQuery(rawQuery); err == nil {
		return q.Get(key)
	}
	return ""
}

// clusterProxy reverse-proxies /proxy/v1/* to the cluster's Nomad HTTP API.
func (h *Handler) clusterProxy() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cid := chi.URLParam(r, "cid")
		c, err := h.Store.GetCluster(cid)
		if err != nil {
			writeErr(w, http.StatusNotFound, "cluster not found")
			return
		}

		target, err := url.Parse(c.NomadAddr)
		if err != nil {
			writeErr(w, http.StatusBadRequest, "invalid cluster address")
			return
		}

		// No client timeout: streaming endpoints (logs follow, exec, fs)
		// are long-lived by design.
		transportClient, err := nomad.HTTPClient(c, 0)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, "tls config: "+err.Error())
			return
		}

		// Rewrite /api/v1/clusters/{cid}/proxy/v1/... -> {addr}/v1/...
		rest := proxyPath(r)
		target.Path = strings.TrimSuffix(target.Path, "/") + rest
		target.RawQuery = r.URL.RawQuery

		proxy := &httputil.ReverseProxy{
			Director: func(req *http.Request) {
				req.URL.Scheme = target.Scheme
				req.URL.Host = target.Host
				req.URL.Path = target.Path
				req.URL.RawPath = ""
				req.Host = target.Host
				if c.Token != "" {
					req.Header.Set("X-Nomad-Token", c.Token)
				}
				req.Header.Del("Cookie")
				// Strip Origin: the browser's origin is webadmin's, not the
				// cluster's — Nomad's websocket upgrader would reject the
				// mismatch for alloc exec.
				req.Header.Del("Origin")
			},
			Transport: transportClient.Transport,
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
				writeErr(w, http.StatusBadGateway, "upstream error: "+err.Error())
			},
		}
		proxy.ServeHTTP(w, r)
	})
}
