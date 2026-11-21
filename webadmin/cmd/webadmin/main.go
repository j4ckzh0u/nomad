// Command webadmin runs the Nomad enterprise management platform.
package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/hashicorp/nomad/webadmin/internal/api"
	"github.com/hashicorp/nomad/webadmin/internal/audit"
	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
	"github.com/hashicorp/nomad/webadmin/internal/web"
)

func main() {
	var (
		addr      = flag.String("addr", envOr("WEBADMIN_ADDR", ":8080"), "listen address")
		dataDir   = flag.String("data-dir", envOr("WEBADMIN_DATA_DIR", "./data"), "data directory")
		adminPass = flag.String("admin-password", envOr("WEBADMIN_ADMIN_PASSWORD", ""), "bootstrap admin password (first run only)")
		adminUser = flag.String("admin-username", envOr("WEBADMIN_ADMIN_USERNAME", "admin"), "bootstrap admin username")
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
		Auth:  &auth.Service{Store: st},
		Audit: &audit.Logger{Store: st},
		Config: api.Config{
			AdminPassword: *adminPass,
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
