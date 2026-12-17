package routes

import (
	"net/http"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/core/middleware"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/handlers"
)

func Register(mux *http.ServeMux, h *handlers.SolicitudHandler, authSecret string) {
	auth := middleware.Auth(authSecret)
	adminOnly := middleware.RequireRole("admin")
	visitadorOrAdmin := middleware.RequireRole("visitador", "admin")

	// Rutas del visitador (crear solicitud, consultar sus propias solicitudes y marcar respuestas como leídas)
	mux.Handle("POST /api/solicitudes-cartera", auth(visitadorOrAdmin(http.HandlerFunc(h.Create))))
	mux.Handle("GET /api/solicitudes-cartera/mias", auth(visitadorOrAdmin(http.HandlerFunc(h.ListMias))))
	mux.Handle("PUT /api/solicitudes-cartera/mias/leer", auth(visitadorOrAdmin(http.HandlerFunc(h.MarcarTodasLeidas))))
	mux.Handle("PUT /api/solicitudes-cartera/{id}/leer", auth(visitadorOrAdmin(http.HandlerFunc(h.MarcarUnaLeida))))

	// Rutas exclusivas de administración (bandeja global, aprobar y rechazar)
	mux.Handle("GET /api/solicitudes-cartera", auth(adminOnly(http.HandlerFunc(h.ListAdmin))))
	mux.Handle("POST /api/solicitudes-cartera/{id}/aprobar", auth(adminOnly(http.HandlerFunc(h.Aprobar))))
	mux.Handle("POST /api/solicitudes-cartera/{id}/rechazar", auth(adminOnly(http.HandlerFunc(h.Rechazar))))
}
