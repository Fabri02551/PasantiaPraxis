package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/client"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/models"
)

func TestAnaliticaUsaEndpointMedicoYOrdenes(t *testing.T) {
	var hitMedicoOrdenes atomic.Int32
	var hitOrdenes atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "read-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/medicos/42/ordenes":
			hitMedicoOrdenes.Add(1)
			_ = json.NewEncoder(w).Encode([]models.Orden{{
				IDOrden:    100,
				FechaOrden: time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC),
				IDEmpresa:  1,
				IDPaciente: 2,
				IDMedico:   42,
				MontoTotal: 150,
			}})
		case "/api/v1/ordenes/100":
			_ = json.NewEncoder(w).Encode(models.Orden{
				IDOrden: 100,
				Items: []models.OrderItem{{
					IDItem:      1,
					IDOrden:     100,
					Descripcion: "Hemograma",
					MontoItem:   150,
				}},
			})
		case "/api/v1/ordenes":
			hitOrdenes.Add(1)
			_ = json.NewEncoder(w).Encode([]models.Orden{})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))
	res := svc.Analitica(context.Background(), models.Filtros{IDMedico: 42})

	if !res.Disponible {
		t.Fatalf("esperaba Disponible=true, error=%q", res.Error)
	}
	if hitMedicoOrdenes.Load() != 1 {
		t.Fatalf("esperaba 1 llamada a /api/v1/medicos/42/ordenes, obtuvo %d", hitMedicoOrdenes.Load())
	}
	if hitOrdenes.Load() != 0 {
		t.Fatalf("no debía llamar /api/v1/ordenes al filtrar por médico")
	}
	if len(res.Ordenes) != 1 || len(res.Ordenes[0].Items) != 1 {
		t.Fatalf("esperaba 1 orden con 1 ítem, obtuvo %+v", res.Ordenes)
	}
}

func TestAnaliticaMedicoNoEspejado404NoRompe(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"error":"médico no encontrado"}`))
	}))
	defer srv.Close()

	svc := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))
	res := svc.Analitica(context.Background(), models.Filtros{IDMedico: 999})

	if !res.Disponible {
		t.Fatalf("404 de médico nuevo debe conservar Disponible=true, obtuvo false")
	}
	if len(res.Ordenes) != 0 {
		t.Fatalf("esperaba 0 órdenes, obtuvo %d", len(res.Ordenes))
	}
}

func TestAdminEndpointsRequierenAdminKeyYAceptan202(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "admin-key" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"error":"se requieren credenciales de administrador"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sync/erp/ordenes":
			w.WriteHeader(http.StatusAccepted)
			_, _ = w.Write([]byte(`{"message":"ERP sync started"}`))
		case r.Method == http.MethodPut && r.URL.Path == "/api/v1/sync/erp/medicos/7/mapeo":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"message":"mapeo guardado"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svcSinAdmin := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))
	if _, _, err := svcSinAdmin.TriggerERPSyncOrdenes(context.Background()); !errors.Is(err, client.ErrAdminKeyNotConfigured) {
		t.Fatalf("esperaba ErrAdminKeyNotConfigured, obtuvo %v", err)
	}

	svcAdmin := NewVentaService(client.NewWithAdminKey(srv.URL, "read-key", "admin-key", 2*time.Second))
	code, msg, err := svcAdmin.TriggerERPSyncOrdenes(context.Background())
	if err != nil || code != http.StatusAccepted || msg.Message == "" {
		t.Fatalf("esperaba 202 con mensaje, obtuvo code=%d msg=%+v err=%v", code, msg, err)
	}

	mapMsg, err := svcAdmin.MapERPMedico(context.Background(), 7, 123)
	if err != nil || mapMsg.Message != "mapeo guardado" {
		t.Fatalf("mapeo falló: msg=%+v err=%v", mapMsg, err)
	}
}

func TestHealthYListarOrdenes(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/health":
			_, _ = w.Write([]byte(`{"status":"ok","service":"praxis-sales-be"}`))
		case "/api/v1/ordenes":
			_ = json.NewEncoder(w).Encode([]models.Orden{
				{IDOrden: 1, FechaOrden: time.Date(2026, 11, 10, 10, 0, 0, 0, time.UTC), MontoTotal: 50},
				{IDOrden: 2, FechaOrden: time.Date(2026, 11, 20, 10, 0, 0, 0, time.UTC), MontoTotal: 120},
			})
		case "/api/v1/ordenes/2":
			_ = json.NewEncoder(w).Encode(models.Orden{
				IDOrden:    2,
				MontoTotal: 120,
				Items:      []models.OrderItem{{IDItem: 9, Descripcion: "Perfil", MontoItem: 120}},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))
	h := svc.Health(context.Background())
	if !h.Disponible || h.Service != "praxis-sales-be" {
		t.Fatalf("health inesperado: %+v", h)
	}

	desde := time.Date(2026, 11, 15, 0, 0, 0, 0, time.UTC)
	ordenes, err := svc.ListarOrdenes(context.Background(), models.Filtros{Desde: &desde})
	if err != nil || len(ordenes) != 1 || ordenes[0].IDOrden != 2 {
		t.Fatalf("ListarOrdenes inesperado: len=%d err=%v", len(ordenes), err)
	}

	det, err := svc.ObtenerOrden(context.Background(), 2)
	if err != nil || len(det.Items) != 1 {
		t.Fatalf("ObtenerOrden inesperado: det=%+v err=%v", det, err)
	}
}

func TestAnaliticaReutilizaCacheDeItemsYEvitaEstampida(t *testing.T) {
	var hitLista atomic.Int32
	var hitDetalle atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/v1/ordenes":
			hitLista.Add(1)
			time.Sleep(25 * time.Millisecond)
			_ = json.NewEncoder(w).Encode([]models.Orden{
				{IDOrden: 10, FechaOrden: time.Date(2026, 11, 10, 10, 0, 0, 0, time.UTC), MontoTotal: 100},
				{IDOrden: 11, FechaOrden: time.Date(2026, 11, 20, 10, 0, 0, 0, time.UTC), MontoTotal: 200},
			})
		case "/api/v1/ordenes/10":
			hitDetalle.Add(1)
			_ = json.NewEncoder(w).Encode(models.Orden{IDOrden: 10, Items: []models.OrderItem{{IDItem: 1, Descripcion: "A", MontoItem: 100}}})
		case "/api/v1/ordenes/11":
			hitDetalle.Add(1)
			_ = json.NewEncoder(w).Encode(models.Orden{IDOrden: 11, Items: []models.OrderItem{{IDItem: 2, Descripcion: "B", MontoItem: 200}}})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	svc := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))

	// Dos llamadas concurrentes con la misma clave deben deduplicarse (1 sola consulta upstream)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			res := svc.Analitica(context.Background(), models.Filtros{})
			if !res.Disponible || len(res.Ordenes) != 2 {
				t.Errorf("resultado inesperado: %+v", res)
			}
		}()
	}
	wg.Wait()

	if hitLista.Load() != 1 {
		t.Fatalf("esperaba 1 llamada a /api/v1/ordenes por deduplicación, obtuvo %d", hitLista.Load())
	}
	if hitDetalle.Load() != 2 {
		t.Fatalf("esperaba 2 llamadas de detalle (una por orden), obtuvo %d", hitDetalle.Load())
	}

	// Cambiar el rango reutiliza el caché de ítems por orden (0 llamadas extra a /ordenes/{id})
	desde := time.Date(2026, 11, 15, 0, 0, 0, 0, time.UTC)
	res2 := svc.Analitica(context.Background(), models.Filtros{Desde: &desde})
	if !res2.Disponible || len(res2.Ordenes) != 1 || len(res2.Ordenes[0].Items) != 1 {
		t.Fatalf("esperaba 1 orden hidratada desde caché de ítems, obtuvo %+v", res2.Ordenes)
	}
	if hitDetalle.Load() != 2 {
		t.Fatalf("no debía volver a pedir detalle de la orden 11, obtuvo %d llamadas", hitDetalle.Load())
	}
}

func TestAnaliticaCacheNegativoCuandoUpstreamFalla(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer srv.Close()

	svc := NewVentaService(client.New(srv.URL, "read-key", 2*time.Second))
	r1 := svc.Analitica(context.Background(), models.Filtros{})
	r2 := svc.Analitica(context.Background(), models.Filtros{})

	if r1.Disponible || r2.Disponible {
		t.Fatalf("esperaba Disponible=false en ambos intentos")
	}
	if hits.Load() != 1 {
		t.Fatalf("esperaba caché negativo evitando 2do golpe upstream, obtuvo %d hits", hits.Load())
	}
}
