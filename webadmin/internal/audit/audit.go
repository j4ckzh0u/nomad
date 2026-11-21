// Package audit records administrative actions.
package audit

import (
	"net"
	"net/http"

	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
)

// Logger writes audit entries.
type Logger struct {
	Store *store.Store
}

// Record persists an audit entry for the request's user.
func (l *Logger) Record(r *http.Request, clusterID, action string, status int, detail string) {
	if l == nil || l.Store == nil {
		return
	}
	u := auth.UserFrom(r.Context())
	uid, uname := int64(0), ""
	if u != nil {
		uid, uname = u.ID, u.Username
	}
	_ = l.Store.AddAudit(uid, uname, clusterID, action, r.Method, r.URL.Path, status, detail, clientIP(r))
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return xff
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
