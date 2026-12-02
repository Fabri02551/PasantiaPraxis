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
	cacheTTL          = 3 * time.Minute
	staleCacheTTL     = 30 * time.Minute
	errorCacheTTL     = 20 * time.Second
	itemsCacheTTL     = 20 * time.Minute
	detalleParalelo   = 24
	maxAdvertencias   = 8
	mensajeSinDetalle = "el microservicio de ventas no respondió; se muestra el cálculo de respaldo del CRM"
)

type cacheItem struct {
	expira      time.Time
	staleExpira time.Time
	data        models.Analitica
}

type itemsCacheEntry struct {
	expira time.Time
	items  []models.OrderItem
}

type inflightCall struct {
	done chan struct{}
	data models.Analitica
}

type VentaService struct {
	client     *client.Client
	mu         sync.Mutex
	cache      map[string]cacheItem
	itemsCache map[int64]itemsCacheEntry
	inflight   map[string]*inflightCall
	refreshing map[string]bool
}

func NewVentaService(c *client.Client) *VentaService {
	return &VentaService{
		client:     c,
		cache:      make(map[string]cacheItem),
		itemsCache: make(map[int64]itemsCacheEntry),
		inflight:   make(map[string]*inflightCall),
		refreshing: make(map[string]bool),
	}
}

// Prewarm precarga en segundo plano las órdenes e ítems recientes al iniciar la
// API para que la primera apertura de Dashboard/Gráficos responda al instante.
func (s *VentaService) Prewarm() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		now := time.Now()
		desde := time.Date(now.Year(), now.Month()-17, 1, 0, 0, 0, 0, time.UTC)
		hasta := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 999999999, time.UTC)
		res := s.Analitica(ctx, models.Filtros{Desde: &desde, Hasta: &hasta})
		if res.Disponible {
			log.Printf("[ventas] precarga completada: %d órdenes en caché", len(res.Ordenes))
		}
	}()
}

// Analitica devuelve las órdenes del rango solicitado con sus ítems. Si el
// microservicio de ventas está caído, devuelve Disponible=false para que el
// frontend use su respaldo local en vez de dejar los tableros en cero.
func (s *VentaService) Analitica(ctx context.Context, filtros models.Filtros) models.Analitica {
	key := cacheKey(filtros)
	now := time.Now()

	s.mu.Lock()
	if item, ok := s.cache[key]; ok {
		if now.Before(item.expira) {
			s.mu.Unlock()
			return item.data
		}
		// Stale-while-revalidate: devolver datos recientes al instante y refrescar en segundo plano.
		if item.data.Disponible && now.Before(item.staleExpira) {
			data := item.data
			if !s.refreshing[key] {
				s.refreshing[key] = true
				go func() {
					bgCtx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
					defer cancel()
					fresh := s.cargar(bgCtx, filtros)
					s.mu.Lock()
					delete(s.refreshing, key)
					if fresh.Disponible {
						t := time.Now()
						s.cache[key] = cacheItem{
							expira:      t.Add(cacheTTL),
							staleExpira: t.Add(staleCacheTTL),
							data:        fresh,
						}
					}
					s.mu.Unlock()
				}()
			}
			s.mu.Unlock()
			return data
		}
	}
	if call, ok := s.inflight[key]; ok {
		s.mu.Unlock()
		select {
		case <-call.done:
			return call.data
		case <-ctx.Done():
			return models.Analitica{
				Fuente:      "sales",
				Actualizado: time.Now().UTC(),
				Desde:       filtros.Desde,
				Hasta:       filtros.Hasta,
				Ordenes:     make([]models.Orden, 0),
				Error:       mensajeSinDetalle,
			}
		}
	}
	call := &inflightCall{done: make(chan struct{})}
	s.inflight[key] = call
	s.mu.Unlock()

	data := s.cargar(ctx, filtros)

	t := time.Now()
	ttl := cacheTTL
	staleTTL := staleCacheTTL
	if !data.Disponible {
		ttl = errorCacheTTL
		staleTTL = errorCacheTTL
	}

	s.mu.Lock()
	s.cache[key] = cacheItem{
		expira:      t.Add(ttl),
		staleExpira: t.Add(staleTTL),
		data:        data,
	}
	call.data = data
	delete(s.inflight, key)
	close(call.done)
	s.mu.Unlock()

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

	// La lista de ventas no incluye los ítems: se reutiliza caché por orden
	// cuando existe y solo se piden en paralelo los faltantes.
	now := time.Now()
	pendientes := make([]int, 0, len(filtradas))
	s.mu.Lock()
	for i := range filtradas {
		if entry, ok := s.itemsCache[filtradas[i].IDOrden]; ok && now.Before(entry.expira) {
			filtradas[i].Items = entry.items
		} else {
			pendientes = append(pendientes, i)
		}
	}
	s.mu.Unlock()

	if len(pendientes) > 0 {
		type resultado struct {
			indice int
			items  []models.OrderItem
			err    error
		}
		sem := make(chan struct{}, detalleParalelo)
		salida := make(chan resultado, len(pendientes))
		var wg sync.WaitGroup

		for _, idx := range pendientes {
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
			}(idx)
		}

		go func() {
			wg.Wait()
			close(salida)
		}()

		expiraItems := time.Now().Add(itemsCacheTTL)
		nuevosItems := make(map[int64]itemsCacheEntry, len(pendientes))
		for r := range salida {
			if r.err != nil {
				if len(out.Advertencias) < maxAdvertencias {
					out.Advertencias = append(out.Advertencias, fmt.Sprintf("orden %d: %v", filtradas[r.indice].IDOrden, r.err))
				}
				continue
			}
			filtradas[r.indice].Items = r.items
			nuevosItems[filtradas[r.indice].IDOrden] = itemsCacheEntry{
				expira: expiraItems,
				items:  r.items,
			}
		}
		if len(nuevosItems) > 0 {
			s.mu.Lock()
			for id, entry := range nuevosItems {
				s.itemsCache[id] = entry
			}
			s.mu.Unlock()
		}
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
	clear(s.itemsCache)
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
