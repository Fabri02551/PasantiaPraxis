package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sort"
	"sync"
	"time"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/client"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/models"
)

const (
	cacheTTL          = 60 * time.Second
	detalleParalelo   = 8
	maxAdvertencias   = 8
	mensajeSinDetalle = "el microservicio de ventas no respondió; se muestra el cálculo de respaldo del CRM"
)

type cacheItem struct {
	expira time.Time
	data   models.Analitica
}

type VentaService struct {
	client *client.Client
	mu     sync.Mutex
	cache  map[string]cacheItem
}

func NewVentaService(c *client.Client) *VentaService {
	return &VentaService{
		client: c,
		cache:  make(map[string]cacheItem),
	}
}

// Analitica devuelve las órdenes del rango solicitado con sus ítems. Si el
// microservicio de ventas está caído, devuelve Disponible=false para que el
// frontend use su respaldo local en vez de dejar los tableros en cero.
func (s *VentaService) Analitica(ctx context.Context, filtros models.Filtros) models.Analitica {
	key := cacheKey(filtros)

	s.mu.Lock()
	if item, ok := s.cache[key]; ok && time.Now().Before(item.expira) {
		s.mu.Unlock()
		return item.data
	}
	s.mu.Unlock()

	data := s.cargar(ctx, filtros)
	if data.Disponible {
		s.mu.Lock()
		s.cache[key] = cacheItem{expira: time.Now().Add(cacheTTL), data: data}
		s.mu.Unlock()
	}
	return data
}

func (s *VentaService) cargar(ctx context.Context, filtros models.Filtros) models.Analitica {
	out := models.Analitica{
		Fuente:      "sales",
		Actualizado: time.Now().UTC(),
		Desde:       filtros.Desde,
		Hasta:       filtros.Hasta,
		Ordenes:     make([]models.Orden, 0),
	}

	var ordenes []models.Orden
	var err error
	if filtros.IDMedico > 0 {
		ordenes, err = s.client.ListarOrdenesPorMedico(ctx, filtros.IDMedico)
		var upErr *client.UpstreamError
		if errors.As(err, &upErr) && upErr.StatusCode == http.StatusNotFound {
			// Médico aún no espejado en sales-db: responder disponible sin error de red.
			out.Disponible = true
			out.Advertencias = append(out.Advertencias, fmt.Sprintf("médico %d aún no sincronizado en ventas", filtros.IDMedico))
			return out
		}
	} else {
		ordenes, err = s.client.ListarOrdenes(ctx)
	}
	if err != nil {
		out.Error = mensajeSinDetalle
		log.Printf("[ventas] %v", err)
		return out
	}

	filtradas := filtrarYOrdenarOrdenes(ordenes, filtros)

	// La lista de ventas no incluye los ítems: se piden en paralelo y con un
	// límite de concurrencia para no saturar al microservicio. Si una orden
	// falla, se conserva la cabecera (monto total) y se registra la advertencia.
	type resultado struct {
		indice int
		items  []models.OrderItem
		err    error
	}
	sem := make(chan struct{}, detalleParalelo)
	salida := make(chan resultado, len(filtradas))
	var wg sync.WaitGroup

	for i := range filtradas {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			detalle, err := s.client.ObtenerOrden(ctx, filtradas[i].IDOrden)
			if err != nil {
				salida <- resultado{indice: i, err: err}
				return
			}
			salida <- resultado{indice: i, items: detalle.Items}
		}(i)
	}

	go func() {
		wg.Wait()
		close(salida)
	}()

	for r := range salida {
		if r.err != nil {
			if len(out.Advertencias) < maxAdvertencias {
				out.Advertencias = append(out.Advertencias, fmt.Sprintf("orden %d: %v", filtradas[r.indice].IDOrden, r.err))
			}
			continue
		}
		filtradas[r.indice].Items = r.items
	}

	sort.SliceStable(filtradas, func(i, j int) bool {
		return filtradas[i].FechaOrden.After(filtradas[j].FechaOrden)
	})

	out.Ordenes = filtradas
	out.Disponible = true
	return out
}

func (s *VentaService) Health(ctx context.Context) models.ServiceHealth {
	st, err := s.client.Health(ctx)
	if err != nil {
		return models.ServiceHealth{
			Disponible: false,
			Status:     "down",
			Error:      err.Error(),
		}
	}
	return *st
}

// ListarOrdenes devuelve las cabeceras de órdenes filtradas sin hidratar los ítems individuales.
func (s *VentaService) ListarOrdenes(ctx context.Context, filtros models.Filtros) ([]models.Orden, error) {
	var ordenes []models.Orden
	var err error
	if filtros.IDMedico > 0 {
		ordenes, err = s.client.ListarOrdenesPorMedico(ctx, filtros.IDMedico)
		var upErr *client.UpstreamError
		if errors.As(err, &upErr) && upErr.StatusCode == http.StatusNotFound {
			return make([]models.Orden, 0), nil
		}
	} else {
		ordenes, err = s.client.ListarOrdenes(ctx)
	}
	if err != nil {
		return nil, err
	}
	return filtrarYOrdenarOrdenes(ordenes, filtros), nil
}

func (s *VentaService) ObtenerOrden(ctx context.Context, id int64) (*models.Orden, error) {
	return s.client.ObtenerOrden(ctx, id)
}

func filtrarYOrdenarOrdenes(ordenes []models.Orden, filtros models.Filtros) []models.Orden {
	filtradas := make([]models.Orden, 0, len(ordenes))
	for _, orden := range ordenes {
		if filtros.IDMedico > 0 && orden.IDMedico != filtros.IDMedico {
			continue
		}
		if filtros.Desde != nil && orden.FechaOrden.Before(*filtros.Desde) {
			continue
		}
		if filtros.Hasta != nil && orden.FechaOrden.After(*filtros.Hasta) {
			continue
		}
		filtradas = append(filtradas, orden)
	}
	sort.SliceStable(filtradas, func(i, j int) bool {
		return filtradas[i].FechaOrden.After(filtradas[j].FechaOrden)
	})
	return filtradas
}

func (s *VentaService) OrdenesDeMedico(ctx context.Context, idMedico int64) ([]models.Orden, error) {
	return s.client.ListarOrdenesPorMedico(ctx, idMedico)
}

func (s *VentaService) MedicosConOrdenes(ctx context.Context) ([]models.MedicoConOrdenes, error) {
	return s.client.ListarMedicosConOrdenes(ctx)
}

func (s *VentaService) SyncStatus(ctx context.Context) (*models.SyncStatus, error) {
	return s.client.ObtenerSyncStatus(ctx)
}

func (s *VentaService) TriggerSyncAll(ctx context.Context) (*models.SyncTriggerResponse, error) {
	s.clearCache()
	return s.client.TriggerSyncAll(ctx)
}

func (s *VentaService) ERPSyncStatus(ctx context.Context) (map[string]any, error) {
	return s.client.ObtenerERPSyncStatus(ctx)
}

func (s *VentaService) TriggerERPSyncOrdenes(ctx context.Context) (int, *models.MessageResponse, error) {
	s.clearCache()
	return s.client.TriggerERPSyncOrdenes(ctx)
}

func (s *VentaService) ListERPOrdenes(ctx context.Context, limit string, offset int, includePayload bool) (*models.ERPStagedOrdersPage, error) {
	return s.client.ListarOrdenesERP(ctx, limit, offset, includePayload)
}

func (s *VentaService) ListERPMedicosPendientes(ctx context.Context) ([]models.ERPPendingDoctor, error) {
	return s.client.ListarMedicosERPPendientes(ctx)
}

func (s *VentaService) PreviewERPAutoMapeo(ctx context.Context) (*models.ERPAutoMappingPreview, error) {
	return s.client.PreviewAutoMapeoERP(ctx)
}

func (s *VentaService) ApplyERPAutoMapeo(ctx context.Context) (int, *models.ERPAutoMappingApplyResponse, error) {
	s.clearCache()
	return s.client.AplicarAutoMapeoERP(ctx)
}

func (s *VentaService) MapERPMedico(ctx context.Context, erpID, crmMedicoID int64) (*models.MessageResponse, error) {
	s.clearCache()
	return s.client.MapearMedicoERP(ctx, erpID, crmMedicoID)
}

func (s *VentaService) clearCache() {
	s.mu.Lock()
	clear(s.cache)
	s.mu.Unlock()
}

func cacheKey(f models.Filtros) string {
	desde, hasta := "", ""
	if f.Desde != nil {
		desde = f.Desde.UTC().Format(time.RFC3339)
	}
	if f.Hasta != nil {
		hasta = f.Hasta.UTC().Format(time.RFC3339)
	}
	return fmt.Sprintf("%s|%s|%d", desde, hasta, f.IDMedico)
}
