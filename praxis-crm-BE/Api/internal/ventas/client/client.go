package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/ventas/models"
)

var ErrAdminKeyNotConfigured = errors.New("SALES_ADMIN_API_KEY no está configurada para operaciones administrativas")

// UpstreamError conserva el código HTTP y mensaje devuelto por el microservicio.
type UpstreamError struct {
	StatusCode int
	Message    string
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("ventas respondió %d: %s", e.StatusCode, e.Message)
}

// Client habla con praxis-sales-BE usando API key de solo lectura (y opcionalmente
// de administrador para endpoints de sync/mapeo ERP). El navegador nunca recibe estas claves.
type Client struct {
	baseURL     string
	apiKey      string
	adminAPIKey string
	http        *http.Client
}

func New(baseURL, apiKey string, timeout time.Duration) *Client {
	return NewWithAdminKey(baseURL, apiKey, "", timeout)
}

func NewWithAdminKey(baseURL, apiKey, adminAPIKey string, timeout time.Duration) *Client {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	dialTimeout := 3 * time.Second
	if timeout < dialTimeout {
		dialTimeout = timeout
	}
	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   dialTimeout,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          64,
		MaxIdleConnsPerHost:   24,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	}
	return &Client{
		baseURL:     strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		apiKey:      strings.TrimSpace(apiKey),
		adminAPIKey: strings.TrimSpace(adminAPIKey),
		http:        &http.Client{Timeout: timeout, Transport: transport},
	}
}

func (c *Client) do(ctx context.Context, method, path string, payload any, requireAdmin bool, out any) (int, error) {
	if c.baseURL == "" {
		return 0, fmt.Errorf("SALES_API_URL no está configurada")
	}

	key := c.apiKey
	if requireAdmin {
		if c.adminAPIKey == "" {
			return 0, ErrAdminKeyNotConfigured
		}
		key = c.adminAPIKey
	}

	var bodyReader io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return 0, fmt.Errorf("serializando petición a ventas: %w", err)
		}
		bodyReader = bytes.NewReader(raw)
	}

	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, bodyReader)
	if err != nil {
		return 0, fmt.Errorf("armando petición a ventas: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if key != "" {
		req.Header.Set("X-API-Key", key)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return 0, fmt.Errorf("consultando ventas: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		msg := strings.TrimSpace(string(rawBody))
		var parsed struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(rawBody, &parsed) == nil && parsed.Error != "" {
			msg = parsed.Error
		}
		return resp.StatusCode, &UpstreamError{StatusCode: resp.StatusCode, Message: msg}
	}

	if out != nil {
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
			return resp.StatusCode, fmt.Errorf("decodificando respuesta de ventas: %w", err)
		}
	}
	return resp.StatusCode, nil
}

func (c *Client) get(ctx context.Context, path string, out any) error {
	_, err := c.do(ctx, http.MethodGet, path, nil, false, out)
	return err
}

func (c *Client) Health(ctx context.Context) (*models.ServiceHealth, error) {
	var raw struct {
		Status  string `json:"status"`
		Service string `json:"service"`
	}
	if err := c.get(ctx, "/health", &raw); err != nil {
		return nil, err
	}
	return &models.ServiceHealth{
		Disponible: raw.Status == "ok",
		Status:     raw.Status,
		Service:    raw.Service,
	}, nil
}

func (c *Client) ListarOrdenes(ctx context.Context) ([]models.Orden, error) {
	var ordenes []models.Orden
	if err := c.get(ctx, "/api/v1/ordenes", &ordenes); err != nil {
		return nil, err
	}
	if ordenes == nil {
		ordenes = make([]models.Orden, 0)
	}
	return ordenes, nil
}

// ListarOrdenesPorMedico consume GET /api/v1/medicos/{id}/ordenes.
func (c *Client) ListarOrdenesPorMedico(ctx context.Context, idMedico int64) ([]models.Orden, error) {
	var ordenes []models.Orden
	if err := c.get(ctx, fmt.Sprintf("/api/v1/medicos/%d/ordenes", idMedico), &ordenes); err != nil {
		return nil, err
	}
	if ordenes == nil {
		ordenes = make([]models.Orden, 0)
	}
	return ordenes, nil
}

// ListarMedicosConOrdenes consume GET /api/v1/medicos/con-ordenes.
func (c *Client) ListarMedicosConOrdenes(ctx context.Context) ([]models.MedicoConOrdenes, error) {
	var list []models.MedicoConOrdenes
	if err := c.get(ctx, "/api/v1/medicos/con-ordenes", &list); err != nil {
		return nil, err
	}
	if list == nil {
		list = make([]models.MedicoConOrdenes, 0)
	}
	for i := range list {
		if list[i].Ordenes == nil {
			list[i].Ordenes = make([]models.Orden, 0)
		}
	}
	return list, nil
}

func (c *Client) ObtenerOrden(ctx context.Context, id int64) (*models.Orden, error) {
	var orden models.Orden
	if err := c.get(ctx, fmt.Sprintf("/api/v1/ordenes/%d", id), &orden); err != nil {
		return nil, err
	}
	if orden.Items == nil {
		orden.Items = make([]models.OrderItem, 0)
	}
	return &orden, nil
}

func (c *Client) ObtenerSyncStatus(ctx context.Context) (*models.SyncStatus, error) {
	var st models.SyncStatus
	if err := c.get(ctx, "/api/v1/sync/status", &st); err != nil {
		return nil, err
	}
	return &st, nil
}

func (c *Client) TriggerSyncAll(ctx context.Context) (*models.SyncTriggerResponse, error) {
	var res models.SyncTriggerResponse
	if _, err := c.do(ctx, http.MethodPost, "/api/v1/sync/all", nil, true, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (c *Client) ObtenerERPSyncStatus(ctx context.Context) (map[string]any, error) {
	var st map[string]any
	if err := c.get(ctx, "/api/v1/sync/erp/status", &st); err != nil {
		return nil, err
	}
	return st, nil
}

func (c *Client) TriggerERPSyncOrdenes(ctx context.Context) (int, *models.MessageResponse, error) {
	var res models.MessageResponse
	code, err := c.do(ctx, http.MethodPost, "/api/v1/sync/erp/ordenes", nil, true, &res)
	if err != nil {
		return code, nil, err
	}
	return code, &res, nil
}

func (c *Client) ListarOrdenesERP(ctx context.Context, limit string, offset int, includePayload bool) (*models.ERPStagedOrdersPage, error) {
	params := url.Values{}
	if limit != "" {
		params.Set("limit", limit)
	}
	if offset > 0 {
		params.Set("offset", strconv.Itoa(offset))
	}
	if includePayload {
		params.Set("include_payload", "true")
	}
	path := "/api/v1/sync/erp/ordenes"
	if qs := params.Encode(); qs != "" {
		path += "?" + qs
	}

	var page models.ERPStagedOrdersPage
	if _, err := c.do(ctx, http.MethodGet, path, nil, includePayload, &page); err != nil {
		return nil, err
	}
	if page.Ordenes == nil {
		page.Ordenes = make([]models.ERPStagedOrder, 0)
	}
	return &page, nil
}

func (c *Client) ListarMedicosERPPendientes(ctx context.Context) ([]models.ERPPendingDoctor, error) {
	var list []models.ERPPendingDoctor
	if err := c.get(ctx, "/api/v1/sync/erp/medicos/pendientes", &list); err != nil {
		return nil, err
	}
	if list == nil {
		list = make([]models.ERPPendingDoctor, 0)
	}
	return list, nil
}

func (c *Client) PreviewAutoMapeoERP(ctx context.Context) (*models.ERPAutoMappingPreview, error) {
	var preview models.ERPAutoMappingPreview
	if err := c.get(ctx, "/api/v1/sync/erp/medicos/auto-mapeo", &preview); err != nil {
		return nil, err
	}
	return &preview, nil
}

func (c *Client) AplicarAutoMapeoERP(ctx context.Context) (int, *models.ERPAutoMappingApplyResponse, error) {
	var res models.ERPAutoMappingApplyResponse
	code, err := c.do(ctx, http.MethodPost, "/api/v1/sync/erp/medicos/auto-mapeo", nil, true, &res)
	if err != nil {
		return code, nil, err
	}
	return code, &res, nil
}

func (c *Client) MapearMedicoERP(ctx context.Context, erpID, crmMedicoID int64) (*models.MessageResponse, error) {
	var res models.MessageResponse
	req := models.ERPMapDoctorRequest{CRMMedicoID: crmMedicoID}
	if _, err := c.do(ctx, http.MethodPut, fmt.Sprintf("/api/v1/sync/erp/medicos/%d/mapeo", erpID), req, true, &res); err != nil {
		return nil, err
	}
	return &res, nil
}
