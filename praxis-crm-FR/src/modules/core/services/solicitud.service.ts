import { apiClient } from '../lib/api'
import type { UbicacionMedico } from '../utils/medicoDireccion'

export type SolicitudEntidadTipo = 'medico' | 'institucion'
export type SolicitudAccion = 'editar' | 'eliminar'
export type SolicitudEstado = 'pendiente' | 'aprobada' | 'rechazada'

export interface MedicoSolicitudPayload {
  nombre: string
  primer_apellido: string
  segundo_apellido: string
  sexo: string
  correo: string
  telefono: string
  ci: string
  nacimiento?: string | null
  ciudad_id: number | null
  codigo?: string | null
  matricula: string
  especialidad_id: number
  es_particular: boolean
  clasificacion: number
  frecuencia_visita?: string | null
  direccion: UbicacionMedico[] | unknown
  notas: Record<string, unknown>
}

export interface InstitucionSolicitudPayload {
  nombre: string
  razon_social: string
  nit: string
  tipo_contrato: string
  telefono: string
  correo: string
  ciudad_id: number | null
  es_particular: boolean
  clasificacion: number
  direccion: UbicacionMedico[] | unknown
}

export interface SolicitudCarteraBE {
  id: number
  visitador_id: number
  visitador_nombre: string
  entidad_tipo: SolicitudEntidadTipo
  entidad_id: number
  entidad_nombre: string
  accion: SolicitudAccion
  motivo_visitador: string
  datos_actuales: MedicoSolicitudPayload | InstitucionSolicitudPayload
  datos_propuestos?: MedicoSolicitudPayload | InstitucionSolicitudPayload | null
  estado: SolicitudEstado
  comentario_admin: string
  resuelto_por?: number | null
  resuelto_por_nombre?: string
  leido_visitador: boolean
  created_at: string
  resolved_at?: string | null
}

export interface CreateSolicitudPayload {
  entidad_tipo: SolicitudEntidadTipo
  entidad_id: number
  accion: SolicitudAccion
  motivo_visitador: string
  datos_propuestos?: MedicoSolicitudPayload | InstitucionSolicitudPayload
}

export const SOLICITUDES_UPDATED_EVENT = 'praxis:solicitudes-updated'

export function emitSolicitudesUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SOLICITUDES_UPDATED_EVENT))
  }
}

export const solicitudService = {
  crear: async (payload: CreateSolicitudPayload) => {
    const res = await apiClient.post<SolicitudCarteraBE>('/api/solicitudes-cartera', payload)
    emitSolicitudesUpdated()
    return res
  },

  mias: () => apiClient.get<SolicitudCarteraBE[]>('/api/solicitudes-cartera/mias'),

  marcarTodasLeidas: async () => {
    const res = await apiClient.put<{ status: string }>('/api/solicitudes-cartera/mias/leer', {})
    emitSolicitudesUpdated()
    return res
  },

  marcarLeida: async (id: number) => {
    const res = await apiClient.put<{ status: string }>(`/api/solicitudes-cartera/${id}/leer`, {})
    emitSolicitudesUpdated()
    return res
  },

  listarAdmin: (estado: SolicitudEstado | '' = '') => {
    const qs = estado ? `?estado=${encodeURIComponent(estado)}` : ''
    return apiClient.get<SolicitudCarteraBE[]>(`/api/solicitudes-cartera${qs}`)
  },

  aprobar: async (id: number, comentario_admin = '') => {
    const res = await apiClient.post<SolicitudCarteraBE>(`/api/solicitudes-cartera/${id}/aprobar`, {
      comentario_admin,
    })
    emitSolicitudesUpdated()
    return res
  },

  rechazar: async (id: number, comentario_admin = '') => {
    const res = await apiClient.post<SolicitudCarteraBE>(`/api/solicitudes-cartera/${id}/rechazar`, {
      comentario_admin,
    })
    emitSolicitudesUpdated()
    return res
  },
}
