package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/core/pkg/response"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/client"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/models"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/services"
)

type VentaHandler struct {
	svc *services.VentaService
}

func NewVentaHandler(svc *services.VentaService) *VentaHandler {
	return &VentaHandler{svc: svc}
}

// GetHealth devuelve el estado del microservicio de ventas sin bloquear con 502 si está caído.
func (h *VentaHandler) GetHealth(w http.ResponseWriter, r *http.Request) {
	response.JSON(w, http.StatusOK, h.svc.Health(r.Context()))
}

func (h *VentaHandler) ListOrdenes(w http.ResponseWriter, r *http.Request) {
	filtros, err := parseFiltros(r)
	if err != nil {
		response.Error(w, http.StatusBadRequest, err.Error())
		return
	}
	ordenes, err := h.svc.ListarOrdenes(r.Context(), filtros)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, ordenes)
}

func (h *VentaHandler) GetOrden(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, http.StatusBadRequest, "id de orden inválido")
		return
	}
	orden, err := h.svc.ObtenerOrden(r.Context(), id)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, orden)
}

// GetAnalitica expone las ventas del microservicio para los gráficos del CRM.
// Siempre responde 200 cuando la consulta es válida; si ventas no está
// disponible, `disponible=false` permite que el frontend use su respaldo.
func (h *VentaHandler) GetAnalitica(w http.ResponseWriter, r *http.Request) {
	filtros, err := parseFiltros(r)
	if err != nil {
		response.Error(w, http.StatusBadRequest, err.Error())
		return
	}

	data := h.svc.Analitica(r.Context(), filtros)
	response.JSON(w, http.StatusOK, data)
}

func (h *VentaHandler) GetMedicoOrdenes(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, http.StatusBadRequest, "id de médico inválido")
		return
	}

	ordenes, err := h.svc.OrdenesDeMedico(r.Context(), id)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, ordenes)
}

func (h *VentaHandler) GetMedicosConOrdenes(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.MedicosConOrdenes(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, list)
}

func (h *VentaHandler) GetSyncStatus(w http.ResponseWriter, r *http.Request) {
	st, err := h.svc.SyncStatus(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, st)
}

func (h *VentaHandler) TriggerSyncAll(w http.ResponseWriter, r *http.Request) {
	res, err := h.svc.TriggerSyncAll(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, res)
}

func (h *VentaHandler) GetERPSyncStatus(w http.ResponseWriter, r *http.Request) {
	st, err := h.svc.ERPSyncStatus(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, st)
}

func (h *VentaHandler) TriggerERPSyncOrdenes(w http.ResponseWriter, r *http.Request) {
	code, res, err := h.svc.TriggerERPSyncOrdenes(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, code, res)
}

func (h *VentaHandler) ListERPOrdenes(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit := q.Get("limit")
	offset := 0
	if rawOffset := q.Get("offset"); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil || parsed < 0 {
			response.Error(w, http.StatusBadRequest, "offset debe ser >= 0")
			return
		}
		offset = parsed
	}
	includePayload := false
	if rawInclude := q.Get("include_payload"); rawInclude != "" {
		if rawInclude != "true" && rawInclude != "false" {
			response.Error(w, http.StatusBadRequest, "include_payload debe ser true o false")
			return
		}
		includePayload = rawInclude == "true"
	}

	page, err := h.svc.ListERPOrdenes(r.Context(), limit, offset, includePayload)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, page)
}

func (h *VentaHandler) ListERPMedicosPendientes(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.ListERPMedicosPendientes(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, list)
}

func (h *VentaHandler) PreviewERPAutoMapeo(w http.ResponseWriter, r *http.Request) {
	preview, err := h.svc.PreviewERPAutoMapeo(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, preview)
}

func (h *VentaHandler) ApplyERPAutoMapeo(w http.ResponseWriter, r *http.Request) {
	code, res, err := h.svc.ApplyERPAutoMapeo(r.Context())
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, code, res)
}

func (h *VentaHandler) MapERPMedico(w http.ResponseWriter, r *http.Request) {
	erpID, err := strconv.ParseInt(r.PathValue("erp_id"), 10, 64)
	if err != nil || erpID <= 0 {
		response.Error(w, http.StatusBadRequest, "erp_id inválido")
		return
	}
	var payload models.ERPMapDoctorRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&payload); err != nil || payload.CRMMedicoID <= 0 {
		response.Error(w, http.StatusBadRequest, "crm_medico_id inválido")
		return
	}

	res, err := h.svc.MapERPMedico(r.Context(), erpID, payload.CRMMedicoID)
	if err != nil {
		writeUpstreamError(w, err)
		return
	}
	response.JSON(w, http.StatusOK, res)
}

func writeUpstreamError(w http.ResponseWriter, err error) {
	if errors.Is(err, client.ErrAdminKeyNotConfigured) {
		response.Error(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	var upErr *client.UpstreamError
	if errors.As(err, &upErr) {
		msg := upErr.Message
		if msg == "" {
			msg = http.StatusText(upErr.StatusCode)
		}
		response.Error(w, upErr.StatusCode, msg)
		return
	}
	response.Error(w, http.StatusBadGateway, err.Error())
}

func parseFiltros(r *http.Request) (models.Filtros, error) {
	var f models.Filtros

	if raw := r.URL.Query().Get("desde"); raw != "" {
		d, err := time.Parse("2006-01-02", raw)
		if err != nil {
			return f, errFecha("desde")
		}
		f.Desde = &d
	}
	if raw := r.URL.Query().Get("hasta"); raw != "" {
		d, err := time.Parse("2006-01-02", raw)
		if err != nil {
			return f, errFecha("hasta")
		}
		// Incluye todo el día indicado.
		fin := d.Add(24*time.Hour - time.Nanosecond)
		f.Hasta = &fin
	}
	if f.Desde != nil && f.Hasta != nil && f.Desde.After(*f.Hasta) {
		return f, errRango()
	}

	if raw := r.URL.Query().Get("idmedico"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			return f, errMedico()
		}
		f.IDMedico = id
	}

	return f, nil
}

type errorConsulta string

func (e errorConsulta) Error() string { return string(e) }

func errFecha(campo string) error {
	return errorConsulta("parámetro " + campo + " inválido; se espera YYYY-MM-DD")
}

func errRango() error {
	return errorConsulta("el rango de fechas es inválido: desde es posterior a hasta")
}

func errMedico() error {
	return errorConsulta("parámetro idmedico inválido")
}
