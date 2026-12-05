package api

import (
	"net/http/httptest"
	"testing"
)

func TestClientIP(t *testing.T) {
	req := httptest.NewRequest("GET", "/", nil)
	req.RemoteAddr = "203.0.113.7:45000"
	req.Header.Set("X-Forwarded-For", "198.51.100.9, 10.0.0.1")

	// Default: forwarded headers are ignored (spoof-proof).
	h := &Handler{}
	if got := h.clientIP(req); got != "203.0.113.7" {
		t.Fatalf("untrusted: got %q, want RemoteAddr host", got)
	}

	// TrustProxy: first XFF entry wins.
	h.Config.TrustProxy = true
	if got := h.clientIP(req); got != "198.51.100.9" {
		t.Fatalf("trusted xff: got %q, want first XFF entry", got)
	}

	// TrustProxy with no forwarded header falls back to RemoteAddr.
	h2 := &Handler{Config: Config{TrustProxy: true}}
	r2 := httptest.NewRequest("GET", "/", nil)
	r2.RemoteAddr = "203.0.113.7:45000"
	if got := h2.clientIP(r2); got != "203.0.113.7" {
		t.Fatalf("trusted no-xff: got %q, want RemoteAddr host", got)
	}
}
