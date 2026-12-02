package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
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
