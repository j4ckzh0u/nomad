// Package auth provides password hashing, sessions, and RBAC helpers.
package auth

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/hashicorp/nomad/webadmin/internal/store"
)

const (
	SessionCookie = "webadmin_session"
	SessionTTL    = 24 * time.Hour
)

type ctxKey int

const ctxUser ctxKey = iota

// ---- login rate limiting (in-memory, per IP) ----

var loginFails = struct {
	sync.Mutex
	m map[string][]time.Time
}{m: map[string][]time.Time{}}

func (s *Service) loginLocked(ip string) bool {
	if s.MaxLoginFails <= 0 {
		return false
	}
	loginFails.Lock()
	defer loginFails.Unlock()
	fails := loginFails.m[ip]
	cutoff := time.Now().Add(-loginWindow)
	kept := fails[:0]
	for _, t := range fails {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	loginFails.m[ip] = kept
	return len(kept) >= s.MaxLoginFails
}

func (s *Service) recordLoginFail(ip string) {
	loginFails.Lock()
	defer loginFails.Unlock()
	loginFails.m[ip] = append(loginFails.m[ip], time.Now())
}

func (s *Service) clearLoginFails(ip string) {
	loginFails.Lock()
	defer loginFails.Unlock()
	delete(loginFails.m, ip)
}

// HashPassword bcrypts a password.
func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.DefaultCost)
	return string(b), err
}

// CheckPassword verifies a password against a bcrypt hash.
func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// Service bundles auth dependencies.
type Service struct {
	Store         *store.Store
	SecureCookies bool // set Secure flag on session cookie (enable behind HTTPS)
	MaxLoginFails int  // per-IP failed logins per window before lockout; 0 = unlimited
}

var (
	errInvalidCredentials = errString("invalid username or password")
	// ErrRateLimited is returned when an IP exceeds the failed-login threshold.
	ErrRateLimited = errString("too many failed login attempts")
)

type errString string

func (e errString) Error() string { return string(e) }

// loginWindow is the rate-limit window for failed logins.
const loginWindow = 5 * time.Minute

// Login verifies credentials and creates a session. Returns token + user.
func (s *Service) Login(username, password, ip, ua string) (string, *store.User, error) {
	if s.MaxLoginFails > 0 && s.loginLocked(ip) {
		return "", nil, ErrRateLimited
	}
	u, err := s.Store.GetUserByUsername(username)
	if err != nil {
		return "", nil, err
	}
	if u.Status != "active" || !CheckPassword(u.PasswordHash, password) {
		s.recordLoginFail(ip)
		return "", nil, errInvalidCredentials
	}
	s.clearLoginFails(ip)
	token, hash, err := store.NewSessionToken()
	if err != nil {
		return "", nil, err
	}
	if err := s.Store.CreateSession(hash, u.ID, SessionTTL, ip, ua); err != nil {
		return "", nil, err
	}
	return token, u, nil
}

// Logout deletes the session for a token.
func (s *Service) Logout(token string) {
	if token != "" {
		s.Store.DeleteSession(store.HashToken(token))
	}
}

// Middleware resolves the session cookie into the request context.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(SessionCookie)
		if err == nil && c.Value != "" {
			if u, err := s.Store.SessionUser(store.HashToken(c.Value)); err == nil && u != nil {
				r = r.WithContext(context.WithValue(r.Context(), ctxUser, u))
			}
		}
		next.ServeHTTP(w, r)
	})
}

// UserFrom returns the authenticated user or nil.
func UserFrom(ctx context.Context) *store.User {
	u, _ := ctx.Value(ctxUser).(*store.User)
	return u
}

// RequireAuth rejects unauthenticated requests.
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if UserFrom(r.Context()) == nil {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequirePerm checks a permission for the current user on a cluster ("" = global).
func RequirePerm(st *store.Store, resource, action string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u := UserFrom(r.Context())
			if u == nil {
				http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
				return
			}
			cid := chi.URLParam(r, "cid")
			ok, err := st.UserHasPermission(u.ID, cid, resource, action)
			if err != nil || !ok {
				http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// SetCookie writes the session cookie.
func (s *Service) SetCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookie,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.SecureCookies,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(SessionTTL.Seconds()),
	})
}

// ClearCookie expires the session cookie.
func ClearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		MaxAge:   -1,
	})
}

// PermissionsFor returns the user's permission keys for a cluster.
func PermissionsFor(st *store.Store, u *store.User, cid string) (map[string]bool, error) {
	return st.UserPermissions(u.ID, cid)
}

// HasAnyPerm reports whether user has resource:action on cid.
func HasPerm(st *store.Store, u *store.User, cid, resource, action string) bool {
	ok, err := st.UserHasPermission(u.ID, cid, resource, action)
	return err == nil && ok
}
