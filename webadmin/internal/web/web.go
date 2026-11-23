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
				if p == "index.html" {
					// Serve directly: FileServer would 301 /index.html to "./",
					// which loops forever for deep links like /jobs/edge-web.
					serveIndex(w, sub)
					return
				}
				http.FileServer(http.FS(sub)).ServeHTTP(w, r)
				return
			}
			// SPA fallback: any unknown path renders index.html.
			serveIndex(w, sub)
			return
		}
		// Frontend not built (or unknown path): serve the placeholder.
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		b, _ := assets.ReadFile("placeholder.html")
		_, _ = w.Write(b)
	})
}

func serveIndex(w http.ResponseWriter, sub fs.FS) {
	b, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		http.Error(w, "index.html missing", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write(b)
}
