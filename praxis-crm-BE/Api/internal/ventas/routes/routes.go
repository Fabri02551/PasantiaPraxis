package routes

import (
	"net/http"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/core/middleware"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/handlers"
)

func Register(mux *http.ServeMux, h *handlers.VentaHandler, authSecret string) {
	auth := middleware.Auth(authSecret)
	adminOVisitador := middleware.RequireRole("admin", "visitador")
	soloAdmin := middleware.RequireRole("admin")

	mux.Handle("GET /api/ventas/health", auth(soloAdmin(http.HandlerFunc(h.GetHealth))))
	mux.Handle("GET /api/ventas/ordenes", auth(soloAdmin(http.HandlerFunc(h.ListOrdenes))))
	mux.Handle("GET /api/ventas/ordenes/{id}", auth(adminOVisitador(http.HandlerFunc(h.GetOrden))))
	mux.Handle("GET /api/ventas/analitica", auth(adminOVisitador(http.HandlerFunc(h.GetAnalitica))))
	mux.Handle("GET /api/ventas/medicos/{id}/ordenes", auth(adminOVisitador(http.HandlerFunc(h.GetMedicoOrdenes))))
	mux.Handle("GET /api/ventas/medicos/con-ordenes", auth(soloAdmin(http.HandlerFunc(h.GetMedicosConOrdenes))))

	mux.Handle("GET /api/ventas/sync/status", auth(soloAdmin(http.HandlerFunc(h.GetSyncStatus))))
	mux.Handle("POST /api/ventas/sync/all", auth(soloAdmin(http.HandlerFunc(h.TriggerSyncAll))))

	mux.Handle("GET /api/ventas/sync/erp/status", auth(soloAdmin(http.HandlerFunc(h.GetERPSyncStatus))))
	mux.Handle("POST /api/ventas/sync/erp/ordenes", auth(soloAdmin(http.HandlerFunc(h.TriggerERPSyncOrdenes))))
	mux.Handle("GET /api/ventas/sync/erp/ordenes", auth(soloAdmin(http.HandlerFunc(h.ListERPOrdenes))))
	mux.Handle("GET /api/ventas/sync/erp/medicos/pendientes", auth(soloAdmin(http.HandlerFunc(h.ListERPMedicosPendientes))))
	mux.Handle("GET /api/ventas/sync/erp/medicos/auto-mapeo", auth(soloAdmin(http.HandlerFunc(h.PreviewERPAutoMapeo))))
	mux.Handle("POST /api/ventas/sync/erp/medicos/auto-mapeo", auth(soloAdmin(http.HandlerFunc(h.ApplyERPAutoMapeo))))
	mux.Handle("PUT /api/ventas/sync/erp/medicos/{erp_id}/mapeo", auth(soloAdmin(http.HandlerFunc(h.MapERPMedico))))
}
