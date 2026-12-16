import { useState, useMemo, useEffect, useCallback } from 'react'
import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import { SidebarMenu } from '../../components/SidebarMenu/SidebarMenu'
import { ColumnChart } from '../../../admin/components/Charts/Charts'
import { MiniClasificacion } from '../../../core/components/ClasificacionPicker/ClasificacionPicker'
import { Toast } from '../../../core/components/Toast/Toast'
import { authService, type CurrentUser } from '../../../auth/services/auth.service'
import { medicoService, type MedicoBE } from '../../../core/services/medico.service'
import { institucionService, type InstitucionBE } from '../../../core/services/institucion.service'
import { personaService, type Persona } from '../../../core/services/persona.service'
import { especialidadService } from '../../../core/services/especialidad.service'
import { ciudadService, type Ciudad } from '../../../core/services/ciudad.service'
import type { VisitaBE, VisitaLaboratorioResumenBE } from '../../../core/services/visita.service'
import type { VentaBE } from '../../../core/services/venta.service'
import {
  descripcionDeMedico,
  direccionPrincipal,
  especialidadPorMedico,
  esRealizada,
  etiquetaMesCorta,
  fechaDeVisitaReal,
  fechaHoraCorta,
  formatEntero,
  formatMoney,
  frecuenciaSemanal,
  getDetalleMedicoVisitador,
  horarioDeMedico,
  institucionDeMedico,
  mesActual,
  mesKey,
  metricasDeMedico,
  nombreMedico,
  nombreVisitadorPorId,
  opcionesMeses,
  ubicacionesDeMedico,
  ultimaVisitaDeMedico,
  type AnalyticsSnapshot,
  type EstadoVentas,
  type FuenteComercial,
} from '../../../core/utils/analytics'
import { displayMedico } from '../../../core/utils/medicoPrefix'
import {
  hospitalFromDireccion,
  firstDireccionTexto,
  normalizeUbicaciones,
} from '../../../core/utils/medicoDireccion'
import './Cartera.css'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({ iconRetinaUrl: markerIcon2x, iconUrl: markerIcon, shadowUrl: markerShadow })

type View = 'home' | 'registro' | 'calendario' | 'planificador' | 'planificador-anual' | 'perfil' | 'notificaciones' | 'medicos' | 'instituciones' | 'comentarios' | 'historial' | 'cartera' | 'completar-visita'

interface Props {
  onNavigate: (view: View) => void
  currentView: View
  onLogout: () => void
}

type EntradaCartera = {
  id: string
  tipo: 'medico' | 'institucion'
  nombre: string
  sexo?: string
  subtitulo: string
  ubicacion: string
  institucionRaw?: InstitucionBE
}

type DetalleMedico = {
  medico: MedicoBE | null
  persona: Persona | null
  visitador: Persona | null
  especialidad: { id: number; nombre: string; codigo: string; status: boolean } | null
  visitas: VisitaBE[]
  labs: VisitaLaboratorioResumenBE[]
  ventas: VentaBE[]
  ventasFuente: FuenteComercial
  ventasEstado: EstadoVentas
}

type FiltroTipo = 'todos' | 'medico' | 'institucion'

const MESES = opcionesMeses(18)

export const CarteraView: React.FC<Props> = ({ onNavigate, currentView, onLogout }) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>('todos')
  const [entradas, setEntradas] = useState<EntradaCartera[]>([])
  const [usuario, setUsuario] = useState<CurrentUser | null>(null)
  const [ciudades, setCiudades] = useState<Ciudad[]>([])
  const [conteos, setConteos] = useState({ medicos: 0, instituciones: 0 })
  const [loading, setLoading] = useState(false)

  // Estado de lectura ampliada (solo lectura: sin edición ni eliminación)
  const [selected, setSelected] = useState<EntradaCartera | null>(null)
  const [detalleMedico, setDetalleMedico] = useState<DetalleMedico | null>(null)
  const [detalleLoading, setDetalleLoading] = useState(false)
  const [mes, setMes] = useState(mesActual())
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)

  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }, [])

  useEffect(() => {
    let cancelled = false
    ciudadService
      .list()
      .then((data) => {
        if (!cancelled) setCiudades(Array.isArray(data) ? data.filter((c) => c.status !== false) : [])
      })
      .catch(() => {
        if (!cancelled) setCiudades([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    authService
      .getMe()
      .then(async (me) => {
        if (cancelled) return
        setUsuario(me)
        const yo = me.persona_id
        if (!yo) {
          setLoading(false)
          return
        }

        const [medicosRes, institucionesRaw, espRaw] = await Promise.all([
          medicoService
            .listByVisitador(yo)
            .catch(() =>
              medicoService
                .list()
                .then((list) => (Array.isArray(list) ? list.filter((m) => m.visitador_id === yo) : []))
                .catch(() => []),
            ),
          institucionService.list().catch(() => []),
          especialidadService.list().catch(() => []),
        ])

        if (cancelled) return

        const especialidadDe = new Map<(typeof espRaw)[number]['id'], string>()
        if (Array.isArray(espRaw)) {
          espRaw.forEach((es) => especialidadDe.set(es.id, es.nombre))
        }

        const institucionesME = (Array.isArray(institucionesRaw) ? institucionesRaw : []).filter(
          (i) => i.visitador_id === yo,
        )

        const medicos: EntradaCartera[] = await Promise.all(
          (medicosRes || []).map(async (b) => {
            let nombre = ''
            let sexo = b.sexo || undefined
            if (b.nombre) {
              nombre = `${b.nombre} ${b.primer_apellido || ''}${b.segundo_apellido ? ' ' + b.segundo_apellido : ''}`.trim()
            } else {
              try {
                const p = await personaService.getById(b.persona_id)
                nombre = `${p.nombre || ''} ${p.primer_apellido || ''}${p.segundo_apellido ? ' ' + p.segundo_apellido : ''}`.trim()
                sexo = p.sexo || undefined
              } catch {
                nombre = `Médico ${b.matricula || b.persona_id}`
              }
            }

            return {
              id: String(b.persona_id),
              tipo: 'medico' as const,
              nombre: nombre || `Médico ${b.matricula || b.persona_id}`,
              sexo,
              subtitulo: b.especialidad || especialidadDe.get(b.especialidad_id) || String(b.especialidad_id),
              ubicacion: hospitalFromDireccion(b.direccion) || 'Sin institución',
            }
          }),
        )

        const instituciones: EntradaCartera[] = (institucionesME as InstitucionBE[]).map((b) => ({
          id: String(b.id),
          tipo: 'institucion' as const,
          nombre: b.nombre || `Institución ${b.id}`,
          subtitulo: b.razon_social || b.tipo_contrato || (b.nit ? `NIT ${b.nit}` : 'Institución'),
          ubicacion: firstDireccionTexto(b.direccion) || 'Sin dirección registrada',
          institucionRaw: b,
        }))

        if (cancelled) return
        setConteos({ medicos: medicos.length, instituciones: instituciones.length })
        setEntradas([...medicos, ...instituciones])
      })
      .catch((err) => {
        if (cancelled) return
        console.warn('[Cartera] Error al cargar cartera', err)
        setEntradas([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const abrirLecturaAmpliada = useCallback(
    async (entrada: EntradaCartera) => {
      setSelected(entrada)
      if (entrada.tipo === 'institucion') {
        setDetalleMedico(null)
        setDetalleLoading(false)
        if (!entrada.institucionRaw) {
          setDetalleLoading(true)
          try {
            const inst = await institucionService.getById(Number(entrada.id))
            setSelected({ ...entrada, institucionRaw: inst })
          } catch {
            showToast('No se pudo ampliar la información de la institución', 'error')
          } finally {
            setDetalleLoading(false)
          }
        }
        return
      }

      const medicoId = Number(entrada.id)
      setDetalleMedico(null)
      setDetalleLoading(true)
      setMes(mesActual())
      try {
        const data = await getDetalleMedicoVisitador(medicoId)
        setDetalleMedico(data as DetalleMedico)
        const claves = data.visitas
          .filter(esRealizada)
          .map((v) => fechaDeVisitaReal(v))
          .filter((d): d is Date => d != null)
          .map(mesKey)
          .sort()
        setMes(claves[claves.length - 1] ?? mesActual())
      } catch (err) {
        console.warn('[Cartera] detalle de médico no disponible', err)
        showToast('No se pudo cargar la lectura ampliada del médico', 'error')
      } finally {
        setDetalleLoading(false)
      }
    },
    [showToast],
  )

  const cerrarLecturaAmpliada = () => {
    setSelected(null)
    setDetalleMedico(null)
    setDetalleLoading(false)
  }

  const ciudadNombre = useCallback(
    (ciudadId?: number | null) => {
      if (ciudadId == null) return '—'
      return ciudades.find((c) => c.id === ciudadId)?.nombre || '—'
    },
    [ciudades],
  )

  const snapshot = useMemo<AnalyticsSnapshot | null>(() => {
    if (!detalleMedico?.medico) return null
    const personas = new Map<number, Persona>()
    if (detalleMedico.persona) personas.set(detalleMedico.medico.persona_id, detalleMedico.persona)
    if (detalleMedico.visitador && detalleMedico.medico.visitador_id != null) {
      personas.set(detalleMedico.medico.visitador_id, detalleMedico.visitador)
    }
    const medicos = new Map<number, MedicoBE>([[detalleMedico.medico.persona_id, detalleMedico.medico]])
    const especialidades = new Map<number, { id: number; nombre: string; codigo: string; status: boolean }>()
    if (detalleMedico.especialidad) especialidades.set(detalleMedico.especialidad.id, detalleMedico.especialidad)
    return {
      visitas: detalleMedico.visitas,
      labs: detalleMedico.labs,
      ventas: detalleMedico.ventas,
      ventasFuente: detalleMedico.ventasFuente,
      ventasEstado: detalleMedico.ventasEstado,
      personas,
      medicos,
      visitadores: [],
      especialidades,
      instituciones: new Map(),
    }
  }, [detalleMedico])

  const medicoId = selected?.tipo === 'medico' ? Number(selected.id) : null
  const metrica = useMemo(
    () => (snapshot && medicoId != null ? metricasDeMedico(snapshot, medicoId, mes) : null),
    [snapshot, medicoId, mes],
  )
  const ultima = useMemo(
    () => (snapshot && medicoId != null ? ultimaVisitaDeMedico(snapshot, medicoId) : null),
    [snapshot, medicoId],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return entradas.filter((e) => {
      if (filtroTipo !== 'todos' && e.tipo !== filtroTipo) return false
      if (!q) return true
      return (
        e.nombre.toLowerCase().includes(q) ||
        e.subtitulo.toLowerCase().includes(q) ||
        e.ubicacion.toLowerCase().includes(q) ||
        e.tipo.toLowerCase().includes(q)
      )
    })
  }, [search, entradas, filtroTipo])

  const resumenNombre = usuario ? [usuario.nombre, usuario.primer_apellido].filter(Boolean).join(' ').trim() : '…'
  const resumenAsignado = (e: EntradaCartera) => (e.tipo === 'medico' ? displayMedico(e.sexo, e.nombre) : e.nombre)

  // ---------------------------------------------------------------------------
  // Vista de Lectura Ampliada (Solo lectura: sin opciones de editar ni eliminar)
  // ---------------------------------------------------------------------------
  if (selected) {
    if (selected.tipo === 'institucion') {
      const inst = selected.institucionRaw
      const ubicaciones = normalizeUbicaciones(inst?.direccion)
      const activa = inst?.status !== false

      return (
        <div className="cartera-page">
          <header className="cartera-header">
            <button className="cartera-back-btn" onClick={cerrarLecturaAmpliada}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
              Volver
            </button>
            <h1 className="header-title">Detalle de institución</h1>
            <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
            </button>
          </header>

          <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

          <div className="cartera-content cartera-content--detail">
            {detalleLoading ? (
              <div className="cartera-detail-loading">Cargando información de la institución…</div>
            ) : (
              <>
                <div className="cartera-detail-banner">
                  <p className="cartera-detail-sub">Mi Cartera · Vista de consulta</p>
                  <span className="cartera-readonly-pill">Solo lectura</span>
                </div>

                <section className="cartera-detail-card">
                  <div className="cartera-detail-top">
                    <div>
                      <h2 className="cartera-detail-name">{inst?.nombre || selected.nombre}</h2>
                      <p className="cartera-detail-espec">{inst?.razon_social || 'Sin razón social registrada'}</p>
                      <p className="cartera-detail-inst">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M3 21h18" />
                          <path d="M5 21V7l7-4 7 4v14" />
                          <path d="M9 21v-5h6v5" />
                        </svg>
                        Asignada a {resumenNombre}
                      </p>
                    </div>
                    <span className={`cartera-status-badge ${activa ? 'cartera-status-badge--ok' : 'cartera-status-badge--off'}`}>
                      <i />
                      {activa ? 'Activa' : 'Inactiva'}
                    </span>
                  </div>

                  <div className="cartera-meta-grid">
                    <div className="cartera-meta-item">
                      <span>NIT</span>
                      <strong>{inst?.nit || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Tipo de contrato</span>
                      <strong>{inst?.tipo_contrato || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Ciudad</span>
                      <strong>{ciudadNombre(inst?.ciudad_id)}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Régimen</span>
                      <strong>{inst?.es_particular ? 'Particular' : 'No particular'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Clasificación</span>
                      <strong><MiniClasificacion valor={inst?.clasificacion ?? 0} /></strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Teléfono</span>
                      <strong>{inst?.telefono || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item cartera-meta-full">
                      <span>Correo electrónico</span>
                      <strong>{inst?.correo || '—'}</strong>
                    </div>
                  </div>
                </section>

                <section className="cartera-detail-card">
                  <h3 className="cartera-section-title">Ubicaciones registradas ({ubicaciones.length})</h3>
                  {ubicaciones.length === 0 ? (
                    <p className="cartera-detail-sub">Esta institución no tiene ubicaciones registradas.</p>
                  ) : (
                    <div className="cartera-ubi-list">
                      {ubicaciones.map((u, idx) => (
                        <div key={u.id || idx} className="cartera-ubi-item">
                          <span className="cartera-ubi-head">{idx + 1}. {u.direccion || 'Sin dirección'}</span>
                          {u.detalle && <p className="cartera-ubi-detail">{u.detalle}</p>}
                          {u.coords ? (
                            <>
                              <div className="cartera-ubi-map">
                                <MapContainer center={u.coords} zoom={14} scrollWheelZoom={false} zoomControl={false} style={{ height: 150, width: '100%' }}>
                                  <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OSM" />
                                  <Marker position={u.coords} />
                                </MapContainer>
                              </div>
                              <span className="cartera-ubi-coords">{u.coords[0].toFixed(4)}, {u.coords[1].toFixed(4)}</span>
                            </>
                          ) : (
                            <div className="cartera-ubi-nocoords">Sin coordenadas geocodificadas.</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
        </div>
      )
    }

    // Lectura ampliada de Médico
    const m = detalleMedico?.medico
    const p = detalleMedico?.persona
    const nombre = m ? nombreMedico(p, resumenAsignado(selected)) : resumenAsignado(selected)
    const activo = m?.status !== false
    const ubicaciones = m ? ubicacionesDeMedico(m) : []
    const notasTexto = m ? descripcionDeMedico(m) : ''

    return (
      <div className="cartera-page">
        <header className="cartera-header">
          <button className="cartera-back-btn" onClick={cerrarLecturaAmpliada}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Volver
          </button>
          <h1 className="header-title">Detalle del médico</h1>
          <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
          </button>
        </header>

        <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

        <div className="cartera-content cartera-content--detail">
          {detalleLoading || !m || !snapshot ? (
            <div className="cartera-detail-loading">Cargando lectura ampliada del médico…</div>
          ) : (
            <>
              <div className="cartera-detail-banner">
                <p className="cartera-detail-sub">Mi Cartera · Información real · {etiquetaMesCorta(mes)}</p>
                <span className="cartera-readonly-pill">Solo lectura</span>
              </div>

              <section className="cartera-detail-card">
                <div className="cartera-detail-top">
                  <div>
                    <h2 className="cartera-detail-name">{nombre}</h2>
                    <p className="cartera-detail-espec">{especialidadPorMedico(snapshot, m)}</p>
                    <p className="cartera-detail-inst">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M3 21h18" />
                        <path d="M5 21V7l7-4 7 4v14" />
                        <path d="M9 21v-5h6v5" />
                      </svg>
                      {institucionDeMedico(m)}
                    </p>
                  </div>
                  <span className={`cartera-status-badge ${activo ? 'cartera-status-badge--ok' : 'cartera-status-badge--off'}`}>
                    <i />
                    {activo ? 'Activo' : 'Inactivo'}
                  </span>
                </div>

                <div className="cartera-meta-grid">
                  <div className="cartera-meta-item">
                    <span>Matrícula</span>
                    <strong>{m.matricula || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>C.I.</span>
                    <strong>{p?.ci || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Teléfono</span>
                    <strong>{p?.telefono || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Correo electrónico</span>
                    <strong>{p?.correo || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Ciudad</span>
                    <strong>{ciudadNombre(p?.ciudad_id)}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Horario de atención</span>
                    <strong>{horarioDeMedico(m)}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Modalidad</span>
                    <strong>{m.es_particular ? 'Particular' : 'No particular'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Clasificación</span>
                    <strong><MiniClasificacion valor={m.clasificacion ?? 0} /></strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Visitador asignado</span>
                    <strong>{nombreVisitadorPorId(snapshot, m.visitador_id)}</strong>
                  </div>
                  <div className="cartera-meta-item cartera-meta-full">
                    <span>Dirección principal</span>
                    <strong>{direccionPrincipal(m)}</strong>
                  </div>
                  {notasTexto && (
                    <div className="cartera-meta-item cartera-meta-full">
                      <span>Descripción / Notas</span>
                      <strong>{notasTexto}</strong>
                    </div>
                  )}
                </div>
              </section>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Ubicaciones de atención ({ubicaciones.length})</h3>
                {ubicaciones.length === 0 ? (
                  <p className="cartera-detail-sub">Este médico no tiene ubicaciones registradas.</p>
                ) : (
                  <div className="cartera-ubi-list">
                    {ubicaciones.map((u, idx) => (
                      <div key={u.id || idx} className="cartera-ubi-item">
                        <span className="cartera-ubi-head">{idx + 1}. {u.direccion || 'Sin dirección'}</span>
                        {u.detalle && <p className="cartera-ubi-detail">{u.detalle}</p>}
                        {u.coords ? (
                          <>
                            <div className="cartera-ubi-map">
                              <MapContainer center={u.coords} zoom={14} scrollWheelZoom={false} zoomControl={false} style={{ height: 150, width: '100%' }}>
                                <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OSM" />
                                <Marker position={u.coords} />
                              </MapContainer>
                            </div>
                            <span className="cartera-ubi-coords">{u.coords[0].toFixed(4)}, {u.coords[1].toFixed(4)}</span>
                          </>
                        ) : (
                          <div className="cartera-ubi-nocoords">Sin coordenadas geocodificadas.</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="cartera-stats-head">
                <h3>Estadísticas del mes</h3>
                <label className="cartera-month-select">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                  <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
                    {MESES.map((x) => (
                      <option key={x.key} value={x.key}>{x.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="cartera-kpis">
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Cantidad de ítems vendidos</span><i /></div>
                  <strong>{formatEntero(metrica?.papeletas ?? 0)}</strong>
                  <small>Ítems en órdenes de venta</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>N.° de ventas</span><i /></div>
                  <strong>{formatEntero(metrica?.ventas ?? 0)}</strong>
                  <small>Órdenes de venta</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Frecuencia de visitas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.visitas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.visitas ?? 0)} visitas en el mes</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Ingresos</span><i /></div>
                  <strong>{formatMoney(metrica?.ingresos ?? 0)}</strong>
                  <small>Microservicio de ventas</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Frecuencia de ventas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.ventas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.ventas ?? 0)} ventas en el mes</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Pacientes enviados</span><i /></div>
                  <strong>{formatEntero(metrica?.pacientes ?? 0)}</strong>
                  <small>Pacientes únicos</small>
                </div>
              </div>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Evolución de ingresos</h3>
                <ColumnChart
                  data={(metrica?.porSemana ?? []).map((x) => ({ label: x.label, value: x.ingresos }))}
                  formatValue={(n) => formatMoney(n)}
                  height={200}
                  color="#0e9a9e"
                />
                <p className="cartera-chart-foot">Ingresos del período · Total del mes: {formatMoney(metrica?.ingresos ?? 0)}</p>
              </section>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Última visita</h3>
                {ultima ? (
                  <div className="cartera-last-row">
                    <span className="cartera-last-icon">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="3" y="4" width="18" height="18" rx="2" />
                        <path d="M16 2v4M8 2v4M3 10h18" />
                      </svg>
                    </span>
                    <div>
                      <strong>{fechaHoraCorta(ultima)}</strong>
                      <span>{nombreVisitadorPorId(snapshot, ultima.id_visitador)} · Completada</span>
                    </div>
                  </div>
                ) : (
                  <p className="cartera-detail-sub">Este médico todavía no tiene visitas realizadas.</p>
                )}
              </section>
            </>
          )}
        </div>

        {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    )
  }

  // ---------------------------------------------------------------------------
  // Listado de Mi Cartera
  // ---------------------------------------------------------------------------
  return (
    <div className="cartera-page">
      <header className="cartera-header">
        <button className="icon-btn" aria-label="Menú" onClick={() => setMenuOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <h1 className="header-title">Mi Cartera</h1>
        <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        </button>
      </header>

      <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

      <div className="cartera-content">
        <div className="cartera-intro">
          <h2>Médicos e instituciones asignados a ti</h2>
          <p>
            {conteos.medicos} médicos · {conteos.instituciones} instituciones · <strong>{resumenNombre}</strong>
          </p>
          <span className="cartera-readonly-pill">Modo lectura ampliada</span>
          {loading && <p style={{ fontSize: 11, color: '#2d9c9c', marginTop: 6 }}>Cargando...</p>}
        </div>

        <div className="cartera-search-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            className="cartera-search-input"
            placeholder="Buscar médico, especialidad, institución o dirección..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="cartera-filters" role="tablist" aria-label="Filtrar cartera">
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'todos' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('todos')}
          >
            Todos ({entradas.length})
          </button>
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'medico' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('medico')}
          >
            Médicos ({conteos.medicos})
          </button>
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'institucion' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('institucion')}
          >
            Instituciones ({conteos.instituciones})
          </button>
        </div>

        <ul className="cartera-list">
          {filtered.map((e) => (
            <li
              key={`${e.tipo}-${e.id}`}
              className="cartera-card"
              onClick={() => abrirLecturaAmpliada(e)}
              role="button"
              tabIndex={0}
              onKeyDown={(ev) => ev.key === 'Enter' && abrirLecturaAmpliada(e)}
            >
              <div className="cartera-info">
                <div className="cartera-title-row">
                  <span className="cartera-nombre">{resumenAsignado(e)}</span>
                  <span className={`cartera-tipo ${e.tipo === 'institucion' ? 'cartera-tipo--institucion' : ''}`}>
                    {e.tipo === 'medico' ? 'Médico' : 'Institución'}
                  </span>
                </div>
                <span className="cartera-esp">{e.subtitulo}</span>
                <span className="cartera-hosp">
                  <span className="cartera-dot" />
                  {e.ubicacion}
                </span>
              </div>
              <div className="cartera-card-right">
                <span className="cartera-ver-label">Ver ficha</span>
                <span className="cartera-chevron">›</span>
              </div>
            </li>
          ))}
        </ul>

        {!loading && filtered.length === 0 && (
          <p className="cartera-empty">
            {entradas.length === 0
              ? `No tienes médicos ni instituciones asignados${usuario ? ` (${resumenNombre})` : ''}`
              : 'Sin resultados en tu cartera.'}
          </p>
        )}

        {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    </div>
  )
}
