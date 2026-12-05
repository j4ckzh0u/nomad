// Command webadmin runs the Nomad enterprise management platform.
package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/hashicorp/nomad/webadmin/internal/api"
	"github.com/hashicorp/nomad/webadmin/internal/audit"
	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
	"github.com/hashicorp/nomad/webadmin/internal/web"
)

func main() {
	var (
		addr       = flag.String("addr", envOr("WEBADMIN_ADDR", ":8080"), "listen address")
		dataDir    = flag.String("data-dir", envOr("WEBADMIN_DATA_DIR", "./data"), "data directory")
		adminPass  = flag.String("admin-password", envOr("WEBADMIN_ADMIN_PASSWORD", ""), "bootstrap admin password (first run only)")
		adminUser  = flag.String("admin-username", envOr("WEBADMIN_ADMIN_USERNAME", "admin"), "bootstrap admin username")
		secureCk   = flag.Bool("secure-cookies", envBool("WEBADMIN_SECURE_COOKIES"), "set Secure flag on session cookie (enable behind HTTPS)")
		maxFails   = flag.Int("max-login-fails", envInt("WEBADMIN_MAX_LOGIN_FAILS", 5), "failed logins per IP per 5min before lockout (0 disables)")
		trustProxy = flag.Bool("trust-proxy", envBool("WEBADMIN_TRUST_PROXY"), "trust X-Forwarded-For from a fronting reverse proxy (enable only when all clients come via the proxy)")
	)
	flag.Parse()

	if err := os.MkdirAll(*dataDir, 0o700); err != nil {
		log.Fatalf("data dir: %v", err)
	}
	dbPath := filepath.Join(*dataDir, "webadmin.db")

	st, err := store.New(dbPath)
	if err != nil {
		log.Fatalf("store: %v", err)
	}
	defer st.Close()

	if err := st.SeedRBAC(); err != nil {
		log.Fatalf("seed rbac: %v", err)
	}

	// Bootstrap the initial admin account on first run.
	n, err := st.UserCount()
	if err != nil {
		log.Fatalf("user count: %v", err)
	}
	if n == 0 {
		pw := *adminPass
		if pw == "" {
			pw = "admin"
			log.Printf("WARNING: no admin password configured; using default 'admin'. Set -admin-password or WEBADMIN_ADMIN_PASSWORD.")
		}
		hash, err := auth.HashPassword(pw)
		if err != nil {
			log.Fatalf("hash password: %v", err)
		}
		u, err := st.CreateUser(*adminUser, hash, "Administrator")
		if err != nil {
			log.Fatalf("create admin: %v", err)
		}
		if rid, err := st.RoleID("admin"); err == nil {
			_ = st.AssignRoleToUser(u.ID, rid, "")
		}
		log.Printf("created bootstrap admin user %q", *adminUser)
	}

	h := &api.Handler{
		Store: st,
		Auth: &auth.Service{
			Store:         st,
			SecureCookies: *secureCk,
			MaxLoginFails: *maxFails,
		},
		Audit: &audit.Logger{Store: st},
		Config: api.Config{
			AdminPassword: *adminPass,
			BaseURL:       envOr("WEBADMIN_BASE_URL", ""),
			TrustProxy:    *trustProxy,
		},
	}

	mux := http.NewServeMux()
	mux.Handle("/api/", h.NewRouter())
	mux.Handle("/", web.Handler())

	log.Printf("webadmin listening on %s (data: %s)", *addr, *dataDir)
	if err := http.ListenAndServe(*addr, mux); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envBool(key string) bool {
	v := strings.ToLower(os.Getenv(key))
	return v == "1" || v == "true" || v == "yes"
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}
