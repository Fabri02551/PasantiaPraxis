package models

import (
	"encoding/json"
	"time"
)

// OrderItem refleja `orderitem` del microservicio de ventas. El CRM solo
// consume estos datos: no los edita ni los persiste.
type OrderItem struct {
	IDItem         int64     `json:"iditem"`
	IDOrden        int64     `json:"idorden"`
	Descripcion    string    `json:"descripcion"`
	MontoItem      float64   `json:"montoitem"`
	MontoDescuento float64   `json:"montodescuento"`
	CreatedAt      time.Time `json:"created_at"`
}

// Orden refleja `orden` del microservicio de ventas, con los nombres
// hidratados que ya devuelve su API y los ítems que se completan desde
// GET /api/v1/ordenes/{id}.
type Orden struct {
	IDOrden          int64       `json:"idorden"`
	FechaOrden       time.Time   `json:"fechaorden"`
	FechaEntrega     *time.Time  `json:"fechaentrega,omitempty"`
	Folio            *string     `json:"folio,omitempty"`
	IDSucursal       *string     `json:"idsucursal,omitempty"`
	IDEmpresa        int64       `json:"idempresa"`
	IDPaciente       int64       `json:"idpaciente"`
	IDMedico         int64       `json:"idmedico"`
	MontoTotal       float64     `json:"montototal"`
	MontoDescuento   float64     `json:"montodescuento"`
	MontoRecargo     float64     `json:"montorecargo"`
	TipoRecargo      int         `json:"tiporecargo"`
	Observaciones    *string     `json:"observaciones,omitempty"`
	DocumentoFactura *string     `json:"documentofactura,omitempty"`
	TipoDocumento    *string     `json:"tipodocumento,omitempty"`
	NombreEmpresa    *string     `json:"nombreempresa,omitempty"`
	NombrePaciente   *string     `json:"nombrepaciente,omitempty"`
	NombreMedico     *string     `json:"nombremedico,omitempty"`
	Items            []OrderItem `json:"items"`
}

// MedicoEspejado refleja un médico espejado en el microservicio de ventas.
type MedicoEspejado struct {
	IDMedico           int64           `json:"idmedico"`
	Nombre             string          `json:"nombre"`
	PrimerApellido     string          `json:"primer_apellido"`
	SegundoApellido    *string         `json:"segundo_apellido,omitempty"`
	Sexo               string          `json:"sexo"`
	Correo             *string         `json:"correo,omitempty"`
	Telefono           *string         `json:"telefono,omitempty"`
	Nacimiento         *time.Time      `json:"nacimiento,omitempty"`
	CI                 *string         `json:"ci,omitempty"`
	CiudadID           *int            `json:"ciudad_id,omitempty"`
	Codigo             *string         `json:"codigo,omitempty"`
	Matricula          string          `json:"matricula"`
	EspecialidadID     int             `json:"especialidad_id"`
	EsParticular       bool            `json:"es_particular"`
	Direccion          json.RawMessage `json:"direccion"`
	Clasificacion      int             `json:"clasificacion"`
	FrecuenciaVisita   *string         `json:"frecuencia_visita,omitempty"`
	Status             bool            `json:"status"`
	CreadoPor          *int            `json:"creado_por,omitempty"`
	ModificadoPor      *int            `json:"modificado_por,omitempty"`
	FechaCreacion      time.Time       `json:"fecha_creacion"`
	UltimaModificacion time.Time       `json:"ultima_modificacion"`
	CiudadNombre       *string         `json:"ciudad,omitempty"`
	EspecialidadNombre *string         `json:"especialidad,omitempty"`
}

// MedicoConOrdenes refleja GET /api/v1/medicos/con-ordenes.
type MedicoConOrdenes struct {
	Medico  MedicoEspejado `json:"medico"`
	Ordenes []Orden        `json:"ordenes"`
}

// SyncResult refleja el resultado de sincronización CRM -> ventas.
type SyncResult struct {
	Ciudades           int `json:"ciudades"`
	Especialidades     int `json:"especialidades"`
	MedicosAgregados   int `json:"medicos_agregados"`
	MedicosModificados int `json:"medicos_modificados"`
	MedicosTotal       int `json:"medicos_total"`
}

// SyncStatus refleja GET /api/v1/sync/status.
type SyncStatus struct {
	LastSyncAt    *time.Time `json:"last_sync_at"`
	LastResult    SyncResult `json:"last_result"`
	TotalCiudades int64      `json:"total_ciudades"`
	TotalEspecial int64      `json:"total_especialidades"`
	TotalMedicos  int64      `json:"total_medicos"`
	LastError     string     `json:"last_error,omitempty"`
	IsRunning     bool       `json:"is_running"`
}

// SyncTriggerResponse refleja POST /api/v1/sync/all y POST /api/v1/sync/medicos.
type SyncTriggerResponse struct {
	Message string     `json:"message"`
	Synced  SyncResult `json:"synced"`
}

// ERPStagedOrder refleja cada orden en staging devuelta por GET /api/v1/sync/erp/ordenes.
type ERPStagedOrder struct {
	ERPOrderID   int64           `json:"erp_order_id"`
	ERPDoctorID  int64           `json:"erp_doctor_id"`
	DoctorName   string          `json:"doctor_name"`
	FechaOrden   time.Time       `json:"fechaorden"`
	CRMDoctorID  *int64          `json:"crm_doctor_id,omitempty"`
	LocalOrderID *int64          `json:"local_order_id,omitempty"`
	Payload      json.RawMessage `json:"payload,omitempty"`
}

// ERPStagedOrdersPage refleja la respuesta paginada de GET /api/v1/sync/erp/ordenes.
type ERPStagedOrdersPage struct {
	Ordenes []ERPStagedOrder `json:"ordenes"`
	Total   int64            `json:"total"`
	Limit   int              `json:"limit"`
	Offset  int              `json:"offset"`
}

// ERPPendingDoctor refleja GET /api/v1/sync/erp/medicos/pendientes.
type ERPPendingDoctor struct {
	ERPDoctorID int64  `json:"erp_doctor_id"`
	Name        string `json:"name"`
	Orders      int64  `json:"orders"`
}

// ERPAutoMappingCandidate refleja un candidato de auto-mapeo ERP -> CRM.
type ERPAutoMappingCandidate struct {
	ERPDoctorID int64 `json:"erp_doctor_id"`
	CRMDoctorID int64 `json:"crm_doctor_id"`
	Orders      int64 `json:"orders"`
}

// ERPAutoMappingPreview refleja GET /api/v1/sync/erp/medicos/auto-mapeo.
type ERPAutoMappingPreview struct {
	Candidates        []ERPAutoMappingCandidate `json:"candidates"`
	MatchingOrders    int64                     `json:"matching_orders"`
	MissingInCRM      int                       `json:"missing_in_crm"`
	DifferentName     []int64                   `json:"different_name"`
	AmbiguousERPNames []int64                   `json:"ambiguous_erp_names"`
	ClaimedCRM        []int64                   `json:"claimed_crm"`
}

// ERPAutoMappingApplyResponse refleja POST /api/v1/sync/erp/medicos/auto-mapeo.
type ERPAutoMappingApplyResponse struct {
	Mapped            int     `json:"mapped"`
	MatchingOrders    int64   `json:"matching_orders"`
	DifferentName     []int64 `json:"different_name"`
	AmbiguousERPNames []int64 `json:"ambiguous_erp_names"`
	ClaimedCRM        []int64 `json:"claimed_crm"`
	MissingInCRM      int     `json:"missing_in_crm"`
	SyncStarted       bool    `json:"sync_started"`
	NextStep          string  `json:"next_step"`
}

// ERPMapDoctorRequest refleja el payload de PUT /api/v1/sync/erp/medicos/{erp_id}/mapeo.
type ERPMapDoctorRequest struct {
	CRMMedicoID int64 `json:"crm_medico_id"`
}

// MessageResponse refleja respuestas simples con campo `message`.
type MessageResponse struct {
	Message string `json:"message"`
}

// ServiceHealth refleja el estado de salud del microservicio de ventas (/health).
type ServiceHealth struct {
	Disponible bool   `json:"disponible"`
	Status     string `json:"status"`
	Service    string `json:"service,omitempty"`
	Error      string `json:"error,omitempty"`
}

// Filtros acota la consulta al rango y médico que pide el panel.
type Filtros struct {
	Desde    *time.Time
	Hasta    *time.Time
	IDMedico int64
}

// Analitica es la respuesta del CRM hacia el frontend. `Disponible=false`
// significa que el microservicio de ventas no respondió: la vista conserva
// el cálculo de respaldo del CRM. `Error` queda para diagnóstico.
type Analitica struct {
	Disponible   bool       `json:"disponible"`
	Fuente       string     `json:"fuente"`
	Actualizado  time.Time  `json:"actualizado"`
	Desde        *time.Time `json:"desde,omitempty"`
	Hasta        *time.Time `json:"hasta,omitempty"`
	Ordenes      []Orden    `json:"ordenes"`
	Advertencias []string   `json:"advertencias,omitempty"`
	Error        string     `json:"error,omitempty"`
}
