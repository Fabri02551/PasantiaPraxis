import { apiClient } from '../lib/api'

// Refleja `orderitem` del microservicio de ventas (praxis-sales-BE).
export type VentaItemBE = {
  iditem?: number
  idorden?: number
  descripcion: string
  montoitem: number
  montodescuento: number
  created_at?: string
}

// Refleja `orden` + los ítems que el CRM completa desde
// GET /api/v1/ordenes/{id}. El frontend nunca llama directo a ventas:
// usa el proxy autenticado del CRM.
export type VentaBE = {
  idorden: number
  fechaorden: string
  fechaentrega?: string | null
  folio?: string | null
  idsucursal?: string | null
  idempresa: number
  idpaciente: number
  idmedico: number
  montototal: number
  montodescuento: number
  montorecargo: number
  tiporecargo?: number
  observaciones?: string | null
  documentofactura?: string | null
  tipodocumento?: string | null
  nombreempresa?: string | null
  nombrepaciente?: string | null
  nombremedico?: string | null
  items: VentaItemBE[]
}

export type MedicoEspejadoBE = {
  idmedico: number
  nombre: string
  primer_apellido: string
  segundo_apellido?: string | null
  sexo: string
  correo?: string | null
  telefono?: string | null
  nacimiento?: string | null
  ci?: string | null
  ciudad_id?: number | null
  codigo?: string | null
  matricula: string
  especialidad_id: number
  es_particular: boolean
  direccion: unknown
  clasificacion: number
  frecuencia_visita?: string | null
  status: boolean
  ciudad?: string | null
  especialidad?: string | null
}

export type MedicoConOrdenesBE = {
  medico: MedicoEspejadoBE
  ordenes: VentaBE[]
}

export type SyncResultBE = {
  ciudades: number
  especialidades: number
  medicos_agregados: number
  medicos_modificados: number
  medicos_total: number
}

export type SyncStatusBE = {
  last_sync_at: string | null
  last_result: SyncResultBE
  total_ciudades: number
  total_especialidades: number
  total_medicos: number
  last_error?: string
  is_running: boolean
}

export type ERPSyncLastResultBE = {
  inserted?: number
  updated?: number
  deleted?: number
  total?: number
  pending_mapping?: number
  auto_mapped_doctors?: number
}

export type ERPSyncStatusBE = {
  enabled: boolean
  timezone?: string
  times?: string[]
  from_date?: string
  to_date?: string
  medico_id?: number
  effective_from_date?: string
  effective_to_date?: string
  is_running?: boolean
  last_success_at?: string | null
  last_result?: ERPSyncLastResultBE | null
  last_error?: string
  staged_orders?: number
  pending_mapping?: number
  imported_erp_orders?: number
  last_scheduled_run_at?: string | null
  scope_error?: string
}

export type SalesHealthBE = {
  disponible: boolean
  status: string
  service?: string
  error?: string
}

export type ERPStagedOrderBE = {
  erp_order_id: number
  erp_doctor_id: number
  doctor_name: string
  fechaorden: string
  crm_doctor_id?: number | null
  local_order_id?: number | null
  payload?: unknown
}

export type ERPStagedOrdersPageBE = {
  ordenes: ERPStagedOrderBE[]
  total: number
  limit: number
  offset: number
}

export type ERPPendingDoctorBE = {
  erp_doctor_id: number
  name: string
  orders: number
}

export type ERPAutoMappingCandidateBE = {
  erp_doctor_id: number
  crm_doctor_id: number
  orders: number
}

export type ERPAutoMappingPreviewBE = {
  candidates: ERPAutoMappingCandidateBE[]
  matching_orders: number
  missing_in_crm: number
  different_name: number[]
  ambiguous_erp_names: number[]
  claimed_crm: number[]
}

export type ERPAutoMappingApplyResponseBE = {
  mapped: number
  matching_orders: number
  different_name: number[]
  ambiguous_erp_names: number[]
  claimed_crm: number[]
  missing_in_crm: number
  sync_started: boolean
  next_step: string
}

export type VentasAnaliticaBE = {
  disponible: boolean
  fuente: 'sales' | string
  actualizado: string
  desde?: string | null
  hasta?: string | null
  ordenes: VentaBE[]
  advertencias?: string[]
  error?: string
}

export type VentasQuery = {
  desde?: string
  hasta?: string
  idmedico?: number
}

export type ERPOrdenesQuery = {
  limit?: number | 'all'
  offset?: number
  include_payload?: boolean
}

export const ventaService = {
  health: () =>
    apiClient.get<SalesHealthBE>('/api/ventas/health'),

  ordenes: (query: VentasQuery = {}) => {
    const params = new URLSearchParams()
    if (query.desde) params.set('desde', query.desde)
    if (query.hasta) params.set('hasta', query.hasta)
    if (query.idmedico != null) params.set('idmedico', String(query.idmedico))
    const qs = params.toString()
    return apiClient.get<VentaBE[]>(`/api/ventas/ordenes${qs ? `?${qs}` : ''}`)
  },

  ordenDetalle: (id: number) =>
    apiClient.get<VentaBE>(`/api/ventas/ordenes/${id}`),

  /**
   * Órdenes del microservicio de ventas en un rango. El CRM las pide con su
   * API key de solo lectura y las devuelve ya autenticadas para el panel.
   */
  analitica: (query: VentasQuery = {}) => {
    const params = new URLSearchParams()
    if (query.desde) params.set('desde', query.desde)
    if (query.hasta) params.set('hasta', query.hasta)
    if (query.idmedico != null) params.set('idmedico', String(query.idmedico))
    const qs = params.toString()
    return apiClient.get<VentasAnaliticaBE>(`/api/ventas/analitica${qs ? `?${qs}` : ''}`)
  },

  ordenesDeMedico: (idMedico: number) =>
    apiClient.get<VentaBE[]>(`/api/ventas/medicos/${idMedico}/ordenes`),

  medicosConOrdenes: () =>
    apiClient.get<MedicoConOrdenesBE[]>('/api/ventas/medicos/con-ordenes'),

  syncStatus: () =>
    apiClient.get<SyncStatusBE>('/api/ventas/sync/status'),

  sincronizarTodo: () =>
    apiClient.post<{ message: string; synced: SyncResultBE }>('/api/ventas/sync/all'),

  erpStatus: () =>
    apiClient.get<ERPSyncStatusBE>('/api/ventas/sync/erp/status'),

  erpSincronizarOrdenes: () =>
    apiClient.post<{ message: string }>('/api/ventas/sync/erp/ordenes'),

  erpOrdenes: (query: ERPOrdenesQuery = {}) => {
    const params = new URLSearchParams()
    if (query.limit != null) params.set('limit', String(query.limit))
    if (query.offset != null && query.offset > 0) params.set('offset', String(query.offset))
    if (query.include_payload != null) params.set('include_payload', String(query.include_payload))
    const qs = params.toString()
    return apiClient.get<ERPStagedOrdersPageBE>(`/api/ventas/sync/erp/ordenes${qs ? `?${qs}` : ''}`)
  },

  erpMedicosPendientes: () =>
    apiClient.get<ERPPendingDoctorBE[]>('/api/ventas/sync/erp/medicos/pendientes'),

  erpAutoMapeoPreview: () =>
    apiClient.get<ERPAutoMappingPreviewBE>('/api/ventas/sync/erp/medicos/auto-mapeo'),

  erpAutoMapeoAplicar: () =>
    apiClient.post<ERPAutoMappingApplyResponseBE>('/api/ventas/sync/erp/medicos/auto-mapeo'),

  erpMapearMedico: (erpId: number, crmMedicoId: number) =>
    apiClient.put<{ message: string }>(`/api/ventas/sync/erp/medicos/${erpId}/mapeo`, {
      crm_medico_id: crmMedicoId,
    }),
}
