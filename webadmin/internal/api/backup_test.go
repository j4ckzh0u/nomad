package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/hashicorp/nomad/webadmin/internal/audit"
	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
)

func loginAs(t *testing.T, h *Handler, username, role string) *http.Cookie {
	t.Helper()
	hash, err := auth.HashPassword("pw")
	if err != nil {
		t.Fatal(err)
	}
	u, err := h.Store.CreateUser(username, hash, username)
	if err != nil {
		t.Fatal(err)
	}
	if role != "" {
		rid, err := h.Store.RoleID(role)
		if err != nil {
			t.Fatal(err)
		}
		if err := h.Store.AssignRoleToUser(u.ID, rid, ""); err != nil {
			t.Fatal(err)
		}
	}
	token, _, err := store.NewSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	if err := h.Store.CreateSession(store.HashToken(token), u.ID, auth.SessionTTL, "ip", "ua"); err != nil {
		t.Fatal(err)
	}
	return &http.Cookie{Name: auth.SessionCookie, Value: token}
}

func doReq(t *testing.T, h *Handler, method, path string, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rr := httptest.NewRecorder()
	h.NewRouter().ServeHTTP(rr, req)
	return rr
}

func TestBackupEndpointsRequirePermAndFlow(t *testing.T) {
	dir := t.TempDir()
	st, err := store.New(dir + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if err := st.SeedRBAC(); err != nil {
		t.Fatal(err)
	}
	h := &Handler{
		Store: st,
		Auth:  &auth.Service{Store: st},
		Audit: &audit.Logger{Store: st},
	}

	admin := loginAs(t, h, "root", "admin")
	viewer := loginAs(t, h, "peep", "viewer")

	// Viewer is forbidden everywhere.
	if rr := doReq(t, h, "POST", "/api/v1/backups", `{"note":"x"}`, viewer); rr.Code != http.StatusForbidden {
		t.Fatalf("viewer create: %d", rr.Code)
	}
	if rr := doReq(t, h, "GET", "/api/v1/backups", "", viewer); rr.Code != http.StatusForbidden {
		t.Fatalf("viewer list: %d", rr.Code)
	}

	// Admin creates a backup.
	rr := doReq(t, h, "POST", "/api/v1/backups", `{"note":"pre-upgrade"}`, admin)
	if rr.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rr.Code, rr.Body.String())
	}
	var created struct {
		ID       string `json:"id"`
		Filename string `json:"filename"`
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("create body: %s err=%v", rr.Body.String(), err)
	}

	// List shows it.
	rr = doReq(t, h, "GET", "/api/v1/backups", "", admin)
	if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), created.ID) {
		t.Fatalf("list: %d %s", rr.Code, rr.Body.String())
	}

	// Download returns a gzip attachment.
	rr = doReq(t, h, "GET", "/api/v1/backups/"+created.ID+"/download", "", admin)
	if rr.Code != http.StatusOK {
		t.Fatalf("download: %d", rr.Code)
	}
	if cd := rr.Header().Get("Content-Disposition"); !strings.Contains(cd, "attachment") {
		t.Fatalf("disposition: %q", cd)
	}
	if len(rr.Body.Bytes()) == 0 {
		t.Fatal("empty download body")
	}

	// Restore succeeds and clears sessions (admin cookie invalidated).
	rr = doReq(t, h, "POST", "/api/v1/backups/"+created.ID+"/restore", "", admin)
	if rr.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rr.Code, rr.Body.String())
	}
	rr = doReq(t, h, "GET", "/api/v1/auth/me", "", admin)
	if rr.Code != http.StatusOK {
		t.Fatalf("me after restore: %d", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), `"user":null`) {
		t.Fatalf("session not cleared after restore: %s", rr.Body.String())
	}

	// Unknown backup id → 404/400.
	rr = doReq(t, h, "POST", "/api/v1/backups/nope/restore", "", loginAs(t, h, "root2", "admin"))
	if rr.Code == http.StatusOK {
		t.Fatal("restore of unknown id succeeded")
	}

	// Delete works.
	rr = doReq(t, h, "DELETE", "/api/v1/backups/"+created.ID, "", loginAs(t, h, "root3", "admin"))
	if rr.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", rr.Code, rr.Body.String())
	}
	rr = doReq(t, h, "GET", "/api/v1/backups", "", loginAs(t, h, "root4", "admin"))
	if strings.Contains(rr.Body.String(), created.ID) {
		t.Fatal("backup still listed after delete")
	}
}
