package api

import (
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/hashicorp/nomad/webadmin/internal/auth"
	"github.com/hashicorp/nomad/webadmin/internal/store"
)

// ---------- platform backup / restore ----------

func (h *Handler) listBackups(w http.ResponseWriter, r *http.Request) {
	backups, err := h.Store.ListBackups()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if backups == nil {
		backups = []*store.Backup{}
	}
	writeJSON(w, http.StatusOK, backups)
}

func (h *Handler) createBackup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Note string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid body")
		return
	}
	u := auth.UserFrom(r.Context())
	by := ""
	if u != nil {
		by = u.Username
	}
	b, err := h.Store.CreateBackup(req.Note, by)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, "", "backup.create", http.StatusOK, b.ID)
	writeJSON(w, http.StatusCreated, b)
}

func (h *Handler) downloadBackup(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "bid")
	data, b, err := h.Store.GetBackupData(id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "backup not found")
		return
	}
	h.Audit.Record(r, "", "backup.download", http.StatusOK, id)
	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+b.Filename+`"`)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}

func (h *Handler) restoreBackup(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "bid")
	u := auth.UserFrom(r.Context())
	by := ""
	if u != nil {
		by = u.Username
	}
	b, err := h.Store.RestoreBackup(id, by)
	if err != nil {
		h.Audit.Record(r, "", "backup.restore.fail", http.StatusBadRequest, err.Error())
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	h.Audit.Record(r, "", "backup.restore", http.StatusOK, id)
	writeJSON(w, http.StatusOK, map[string]any{"status": "restored", "backup": b})
}

func (h *Handler) deleteBackup(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "bid")
	if err := h.Store.DeleteBackup(id); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	h.Audit.Record(r, "", "backup.delete", http.StatusOK, id)
	writeJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}
