// Package web embeds the built frontend assets.
package web

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist placeholder.html
var assets embed.FS

// Handler serves the SPA: static assets when present, index.html fallback,
// or the placeholder page when the frontend has not been built.
func Handler() http.Handler {
	sub, err := fs.Sub(assets, "dist")
	if err != nil {
		sub = nil
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if p == "" || p == "." {
			p = "index.html"
		}
		if sub != nil {
			if f, err := sub.Open(p); err == nil {
				f.Close()
				http.FileServer(http.FS(sub)).ServeHTTP(w, r)
				return
			}
			if p != "index.html" {
				// SPA fallback.
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/index.html"
				http.FileServer(http.FS(sub)).ServeHTTP(w, r2)
				return
			}
		}
		// Frontend not built (or unknown path): serve the placeholder.
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		b, _ := assets.ReadFile("placeholder.html")
		_, _ = w.Write(b)
	})
}
