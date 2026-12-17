package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/core/middleware"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/core/pkg/response"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/models"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/repository"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/services"
)

type SolicitudHandler struct {
	svc *services.SolicitudService
}

func NewSolicitudHandler(svc *services.SolicitudService) *SolicitudHandler {
	return &SolicitudHandler{svc: svc}
}

func (h *SolicitudHandler) Create(w http.ResponseWriter, r *http.Request) {
	personaID := middleware.UserPersonaID(r.Context())
	if personaID == nil {
		response.Error(w, http.StatusForbidden, "tu usuario no tiene perfil de visitador asociado")
		return
	}

	var req models.CreateSolicitudRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		response.Error(w, http.StatusBadRequest, "json inválido")
		return
	}

	req.EntidadTipo = strings.TrimSpace(strings.ToLower(req.EntidadTipo))
	req.Accion = strings.TrimSpace(strings.ToLower(req.Accion))
	if req.EntidadID <= 0 {
		response.Error(w, http.StatusBadRequest, "entidad_id es obligatorio")
		return
	}
	if req.EntidadTipo != "medico" && req.EntidadTipo != "institucion" {
		response.Error(w, http.StatusBadRequest, "entidad_tipo debe ser 'medico' o 'institucion'")
		return
	}
	if req.Accion != "editar" && req.Accion != "eliminar" {
		response.Error(w, http.StatusBadRequest, "accion debe ser 'editar' o 'eliminar'")
		return
	}

	created, err := h.svc.Create(r.Context(), *personaID, req)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrSinPermiso):
			response.Error(w, http.StatusForbidden, err.Error())
		case errors.Is(err, repository.ErrSolicitudDuplicada):
			response.Error(w, http.StatusConflict, err.Error())
		case errors.Is(err, repository.ErrNoEncontrado):
			response.Error(w, http.StatusNotFound, err.Error())
		case errors.Is(err, repository.ErrDatosInvalidos):
			response.Error(w, http.StatusBadRequest, err.Error())
		default:
			response.Error(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	response.JSON(w, http.StatusCreated, created)
}

func (h *SolicitudHandler) ListAdmin(w http.ResponseWriter, r *http.Request) {
	estado := r.URL.Query().Get("estado")
	items, err := h.svc.ListAdmin(r.Context(), estado)
	if err != nil {
		response.Error(w, http.StatusInternalServerError, err.Error())
		return
	}
	response.JSON(w, http.StatusOK, items)
}

func (h *SolicitudHandler) ListMias(w http.ResponseWriter, r *http.Request) {
	personaID := middleware.UserPersonaID(r.Context())
	if personaID == nil {
		response.JSON(w, http.StatusOK, []models.SolicitudCartera{})
		return
	}
	items, err := h.svc.ListByVisitador(r.Context(), *personaID)
	if err != nil {
		response.Error(w, http.StatusInternalServerError, err.Error())
		return
	}
	response.JSON(w, http.StatusOK, items)
}

func (h *SolicitudHandler) MarcarTodasLeidas(w http.ResponseWriter, r *http.Request) {
	personaID := middleware.UserPersonaID(r.Context())
	if personaID == nil {
		response.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
		return
	}
	if err := h.svc.MarcarLeidasVisitador(r.Context(), *personaID, nil); err != nil {
		response.Error(w, http.StatusInternalServerError, err.Error())
		return
	}
	response.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *SolicitudHandler) MarcarUnaLeida(w http.ResponseWriter, r *http.Request) {
	personaID := middleware.UserPersonaID(r.Context())
	if personaID == nil {
		response.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
		return
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		response.Error(w, http.StatusBadRequest, "id inválido")
		return
	}
	if err := h.svc.MarcarLeidasVisitador(r.Context(), *personaID, &id); err != nil {
		response.Error(w, http.StatusInternalServerError, err.Error())
		return
	}
	response.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *SolicitudHandler) Aprobar(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		response.Error(w, http.StatusBadRequest, "id inválido")
		return
	}

	var req models.ResolverSolicitudRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req)
	}

	updated, err := h.svc.Aprobar(r.Context(), id, middleware.UserPersonaID(r.Context()), req.ComentarioAdmin)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrNoEncontrado):
			response.Error(w, http.StatusNotFound, err.Error())
		case errors.Is(err, repository.ErrYaResuelta), errors.Is(err, repository.ErrCarteraModificada):
			response.Error(w, http.StatusConflict, err.Error())
		case errors.Is(err, repository.ErrDatosInvalidos):
			response.Error(w, http.StatusBadRequest, err.Error())
		default:
			if strings.Contains(strings.ToLower(err.Error()), "duplicate key") {
				response.Error(w, http.StatusConflict, "matrícula o NIT duplicado en otro registro existente")
				return
			}
			response.Error(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	response.JSON(w, http.StatusOK, updated)
}

func (h *SolicitudHandler) Rechazar(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		response.Error(w, http.StatusBadRequest, "id inválido")
		return
	}

	var req models.ResolverSolicitudRequest
	if r.Body != nil {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			response.Error(w, http.StatusBadRequest, "json inválido")
			return
		}
	}

	updated, err := h.svc.Rechazar(r.Context(), id, middleware.UserPersonaID(r.Context()), req.ComentarioAdmin)
	if err != nil {
		switch {
		case errors.Is(err, repository.ErrNoEncontrado):
			response.Error(w, http.StatusNotFound, err.Error())
		case errors.Is(err, repository.ErrYaResuelta):
			response.Error(w, http.StatusConflict, err.Error())
		default:
			response.Error(w, http.StatusInternalServerError, err.Error())
		}
		return
	}

	response.JSON(w, http.StatusOK, updated)
}
