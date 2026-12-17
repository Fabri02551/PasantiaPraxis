import { useEffect, useMemo, useState } from 'react'
import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import {
  solicitudService,
  type InstitucionSolicitudPayload,
  type MedicoSolicitudPayload,
  type SolicitudCarteraBE,
} from '../../../core/services/solicitud.service'
import { ciudadService, type Ciudad } from '../../../core/services/ciudad.service'
import { especialidadService, type Especialidad } from '../../../core/services/especialidad.service'
import { nivelClasificacion } from '../../../core/components/ClasificacionPicker/ClasificacionPicker'
import { invalidarAnalytics } from '../../../core/utils/analytics'
import { normalizeUbicaciones, type UbicacionMedico } from '../../../core/utils/medicoDireccion'
import './SolicitudReviewModal.css'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({ iconRetinaUrl: markerIcon2x, iconUrl: markerIcon, shadowUrl: markerShadow })

interface Props {
  solicitud: SolicitudCarteraBE
  onClose: () => void
  onResolved?: (actualizada: SolicitudCarteraBE) => void
}

type DiffRow = {
  campo: string
  actual: string
  propuesto: string
  cambio: boolean
}

function etiquetaSexo(raw?: string | null): string {
  const s = (raw || '').trim().toLowerCase()
  if (!s) return '—'
  if (s === 'm' || s.startsWith('masc')) return 'Masculino'
  if (s === 'f' || s.startsWith('fem')) return 'Femenino'
  return raw!.trim()
}

function etiquetaClasif(val?: number | null): string {
  const n = nivelClasificacion(Number(val) || 0)
  return n.valor === 0 ? '0 · Sin clasificar' : `${n.etiqueta} (${n.valor}/5)`
}

function leerObjetoNotas(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return raw as Record<string, unknown>
}

function textoNota(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

function formatCoords(c: [number, number] | null | undefined): string {
  if (!c || c.length !== 2) return 'Sin pin GPS'
  return `${c[0].toFixed(5)}, ${c[1].toFixed(5)}`
}

export const SolicitudReviewModal: React.FC<Props> = ({ solicitud, onClose, onResolved }) => {
  const [comentario, setComentario] = useState('')
  const [soloCambios, setSoloCambios] = useState(false)
  const [busy, setBusy] = useState<'aprobar' | 'rechazar' | null>(null)
  const [error, setError] = useState('')
  const [ciudades, setCiudades] = useState<Ciudad[]>([])
  const [especialidades, setEspecialidades] = useState<Especialidad[]>([])

  useEffect(() => {
    let cancelled = false
    ciudadService
      .list()
      .then((c) => { if (!cancelled && Array.isArray(c)) setCiudades(c) })
      .catch(() => undefined)
    especialidadService
      .list()
      .then((e) => { if (!cancelled && Array.isArray(e)) setEspecialidades(e) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  const nombreCiudad = (id?: number | null) => {
    if (id == null) return '—'
    return ciudades.find((c) => c.id === id)?.nombre || `Ciudad #${id}`
  }

  const nombreEsp = (id?: number | null) => {
    if (!id) return '—'
    const found = especialidades.find((e) => e.id === id)
    return found ? `${found.nombre} (${found.codigo})` : `Especialidad #${id}`
  }

  const { filasDiff, ubicacionesActuales, ubicacionesPropuestas } = useMemo(() => {
    if (solicitud.accion !== 'editar' || !solicitud.datos_propuestos) {
      return {
        filasDiff: [] as DiffRow[],
        ubicacionesActuales: normalizeUbicaciones(solicitud.datos_actuales?.direccion),
        ubicacionesPropuestas: [] as UbicacionMedico[],
      }
    }

    const rows: DiffRow[] = []
    const push = (campo: string, a?: string | null, p?: string | null) => {
      const va = (a ?? '').trim() || '—'
      const vp = (p ?? '').trim() || '—'
      rows.push({ campo, actual: va, propuesto: vp, cambio: va !== vp })
    }

    const ubisAct = normalizeUbicaciones(solicitud.datos_actuales?.direccion)
    const ubisProp = normalizeUbicaciones(solicitud.datos_propuestos?.direccion)

    if (solicitud.entidad_tipo === 'medico') {
      const act = solicitud.datos_actuales as MedicoSolicitudPayload
      const prop = solicitud.datos_propuestos as MedicoSolicitudPayload
      const notasAct = leerObjetoNotas(act.notas)
      const notasProp = leerObjetoNotas(prop.notas)

      const horarioAct = textoNota(notasAct, 'programacion', 'horario', 'horario_atencion')
      const horarioProp = textoNota(notasProp, 'programacion', 'horario', 'horario_atencion')
      const descAct = textoNota(notasAct, 'descripcion')
      const descProp = textoNota(notasProp, 'descripcion')
      const codAct = (act.codigo || textoNota(notasAct, 'medico_id')) || ''
      const codProp = (prop.codigo || textoNota(notasProp, 'medico_id') || codAct) || ''

      push('Nombre', act.nombre, prop.nombre)
      push('Primer apellido', act.primer_apellido, prop.primer_apellido)
      push('Segundo apellido', act.segundo_apellido, prop.segundo_apellido)
      push('Sexo', etiquetaSexo(act.sexo), etiquetaSexo(prop.sexo))
      push('C.I.', act.ci, prop.ci)
      push('Fecha de nacimiento', act.nacimiento || '', prop.nacimiento ?? act.nacimiento ?? '')
      push('Teléfono', act.telefono, prop.telefono)
      push('Correo electrónico', act.correo, prop.correo)
      push('Ciudad', nombreCiudad(act.ciudad_id), nombreCiudad(prop.ciudad_id))
      push('Matrícula', act.matricula, prop.matricula)
      push('Código / ID Kardex', codAct, codProp)
      push('Especialidad', nombreEsp(act.especialidad_id), nombreEsp(prop.especialidad_id))
      push('Modalidad', act.es_particular ? 'Particular' : 'No particular', prop.es_particular ? 'Particular' : 'No particular')
      push('Clasificación', etiquetaClasif(act.clasificacion), etiquetaClasif(prop.clasificacion))
      push('Frecuencia de visita', act.frecuencia_visita || '', prop.frecuencia_visita ?? act.frecuencia_visita ?? '')
      push('Horario / Programación', horarioAct, horarioProp || (Object.keys(notasProp).length === 0 ? horarioAct : ''))
      push('Descripción / Notas', descAct, descProp)
    } else {
      const act = solicitud.datos_actuales as InstitucionSolicitudPayload
      const prop = solicitud.datos_propuestos as InstitucionSolicitudPayload
      push('Nombre', act.nombre, prop.nombre)
      push('Razón social', act.razon_social, prop.razon_social)
      push('NIT', act.nit, prop.nit)
      push('Tipo de contrato', act.tipo_contrato, prop.tipo_contrato)
      push('Ciudad', nombreCiudad(act.ciudad_id), nombreCiudad(prop.ciudad_id))
      push('Teléfono', act.telefono, prop.telefono)
      push('Correo electrónico', act.correo, prop.correo)
      push('Régimen', act.es_particular ? 'Particular' : 'No particular', prop.es_particular ? 'Particular' : 'No particular')
      push('Clasificación', etiquetaClasif(act.clasificacion), etiquetaClasif(prop.clasificacion))
    }

    // Desglose detallado ubicación por ubicación (institución, dirección, detalle y coordenadas GPS)
    push('Cantidad de ubicaciones', String(ubisAct.length), String(ubisProp.length))
    const maxUbis = Math.max(ubisAct.length, ubisProp.length)
    for (let i = 0; i < maxUbis; i++) {
      const ua = ubisAct[i]
      const up = ubisProp[i]
      const pref = `Ubicación ${i + 1}`
      if (solicitud.entidad_tipo === 'medico' || ua?.hospital || up?.hospital) {
        push(`${pref} · Institución / Consultorio`, ua?.hospital || '', up?.hospital || '')
      }
      push(`${pref} · Dirección`, ua?.direccion || (ua ? '' : '(No existía)'), up?.direccion || (up ? '' : '(Eliminada)'))
      push(`${pref} · Detalle / Piso`, ua?.detalle || '', up?.detalle || '')
      push(`${pref} · Pin GPS (Mapa)`, ua ? formatCoords(ua.coords) : '(No existía)', up ? formatCoords(up.coords) : '(Eliminada)')
    }

    return {
      filasDiff: rows,
      ubicacionesActuales: ubisAct,
      ubicacionesPropuestas: ubisProp,
    }
  }, [solicitud, ciudades, especialidades])

  const cambiosDetectados = useMemo(() => filasDiff.filter((f) => f.cambio), [filasDiff])
  const filasMostradas = soloCambios && cambiosDetectados.length > 0 ? cambiosDetectados : filasDiff

  const resolver = async (decision: 'aprobar' | 'rechazar') => {
    if (busy) return
    setBusy(decision)
    setError('')
    try {
      const res = decision === 'aprobar'
        ? await solicitudService.aprobar(solicitud.id, comentario.trim())
        : await solicitudService.rechazar(solicitud.id, comentario.trim())
      if (decision === 'aprobar') invalidarAnalytics()
      onResolved?.(res)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const fechaCreacion = new Date(solicitud.created_at).toLocaleString('es-BO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

  return (
    <div className="srm-overlay" onClick={() => !busy && onClose()}>
      <div className="srm-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="srm-head">
          <div className="srm-head-left">
            <h3>Solicitud #{solicitud.id}</h3>
            <span className={`srm-pill srm-pill--${solicitud.accion}`}>
              {solicitud.accion === 'editar' ? 'Edición' : 'Eliminación'}
            </span>
            <span className={`srm-pill srm-pill--${solicitud.estado}`}>
              {solicitud.estado === 'pendiente' ? 'Pendiente' : solicitud.estado === 'aprobada' ? 'Aprobada' : 'Rechazada'}
            </span>
          </div>
          <button className="srm-close" onClick={onClose} disabled={busy != null} aria-label="Cerrar">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="srm-body">
          <div className="srm-meta">
            <div className="srm-meta-item">
              <span>{solicitud.entidad_tipo === 'medico' ? 'Médico en cartera' : 'Institución en cartera'}</span>
              <strong>{solicitud.entidad_nombre}</strong>
            </div>
            <div className="srm-meta-item">
              <span>Solicitado por (Visitador)</span>
              <strong>{solicitud.visitador_nombre || `Visitador #${solicitud.visitador_id}`}</strong>
            </div>
            <div className="srm-meta-item">
              <span>Fecha de solicitud</span>
              <strong>{fechaCreacion}</strong>
            </div>
            <div className="srm-meta-item">
              <span>Tipo de operación</span>
              <strong>{solicitud.accion === 'editar' ? 'Modificación de datos' : 'Baja lógica de cartera'}</strong>
            </div>
          </div>

          <div className="srm-motivo">
            <span>Motivo indicado por el visitador</span>
            <p>{solicitud.motivo_visitador || 'Sin motivo especificado.'}</p>
          </div>

          {solicitud.accion === 'editar' ? (
            <>
              <div className={`srm-changed-summary ${cambiosDetectados.length === 0 ? 'srm-changed-summary--empty' : ''}`}>
                <h4>
                  {cambiosDetectados.length > 0
                    ? `Resumen de campos modificados (${cambiosDetectados.length})`
                    : 'No se detectaron diferencias entre los valores guardados y los enviados'}
                </h4>
                {cambiosDetectados.length > 0 && (
                  <div className="srm-changed-list">
                    {cambiosDetectados.map((c) => (
                      <div key={c.campo} className="srm-changed-item">
                        <span className="srm-changed-label">{c.campo}</span>
                        <span className="srm-changed-old">{c.actual}</span>
                        <span className="srm-changed-arrow">→</span>
                        <span className="srm-changed-new">{c.propuesto}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {ubicacionesPropuestas.some((u) => u.coords != null) && (
                <div>
                  <h4 className="srm-section-title" style={{ marginBottom: 8 }}>
                    Vista en mapa de ubicaciones propuestas
                  </h4>
                  <div className="srm-maps-grid">
                    {ubicacionesPropuestas.map((up, idx) => {
                      if (!up.coords) return null
                      const ua = ubicacionesActuales[idx]
                      const coordsCambio = formatCoords(ua?.coords) !== formatCoords(up.coords)
                      return (
                        <div key={up.id || idx} className={`srm-map-card ${coordsCambio ? 'srm-map-card--changed' : ''}`}>
                          <div className="srm-map-card-head">
                            <span>Ubicación {idx + 1}</span>
                            {coordsCambio && <span className="srm-diff-badge">Pin nuevo/modificado</span>}
                          </div>
                          <span className="srm-map-card-addr">
                            {[up.hospital, up.direccion, up.detalle].filter(Boolean).join(' · ') || 'Ubicación marcada por coordenadas GPS'}
                          </span>
                          <div className="srm-map-box">
                            <MapContainer center={up.coords} zoom={14} scrollWheelZoom={false} zoomControl={false} style={{ height: 135, width: '100%' }}>
                              <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OSM" />
                              <Marker position={up.coords} />
                            </MapContainer>
                          </div>
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#0e7c74' }}>
                            GPS: {formatCoords(up.coords)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="srm-section-head">
                <h4 className="srm-section-title">
                  Ficha comparativa completa ({filasDiff.length} campos revisados)
                </h4>
                {cambiosDetectados.length > 0 && (
                  <button
                    type="button"
                    className="srm-filter-toggle"
                    onClick={() => setSoloCambios((v) => !v)}
                  >
                    {soloCambios ? `Ver todos los campos (${filasDiff.length})` : `Ver solo modificados (${cambiosDetectados.length})`}
                  </button>
                )}
              </div>

              <div className="srm-diff-wrap">
                <table className="srm-diff-table">
                  <thead>
                    <tr>
                      <th>Campo</th>
                      <th>Valor actual</th>
                      <th>Valor propuesto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasMostradas.map((f) => (
                      <tr key={f.campo} className={f.cambio ? 'srm-diff-row--changed' : ''}>
                        <td className="srm-diff-field">
                          {f.campo}
                          {f.cambio && <span className="srm-diff-badge">Modificado</span>}
                        </td>
                        <td className="srm-diff-old">{f.actual}</td>
                        <td className="srm-diff-new">{f.propuesto}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="srm-delete-box">
              El visitador solicita <strong>dar de baja</strong> a{' '}
              <strong>{solicitud.entidad_nombre}</strong> ({solicitud.entidad_tipo === 'medico' ? 'Médico' : 'Institución'}).
              <br />
              Si apruebas esta solicitud, el registro pasará a estado inactivo (<code>status = false</code>
              {solicitud.entidad_tipo === 'medico' ? ' y liberación de matrícula' : ''}) y dejará de aparecer en su cartera activa. Si la rechazas, permanecerá sin cambios.
            </div>
          )}

          {solicitud.estado === 'pendiente' ? (
            <label className="srm-comment-label">
              Respuesta o nota para el visitador (opcional)
              <textarea
                value={comentario}
                onChange={(e) => setComentario(e.target.value)}
                placeholder="Ej. Cambios verificados y aprobados / Rechazado porque falta confirmar el NIT..."
                disabled={busy != null}
              />
            </label>
          ) : (
            <div className="srm-resolved-box">
              <strong>
                {solicitud.estado === 'aprobada' ? '✓ Solicitud aprobada' : '✗ Solicitud rechazada'}
              </strong>
              {solicitud.resuelto_por_nombre ? ` por ${solicitud.resuelto_por_nombre}` : ''}
              {solicitud.resolved_at
                ? ` el ${new Date(solicitud.resolved_at).toLocaleString('es-BO')}`
                : ''}
              {solicitud.comentario_admin && (
                <p style={{ margin: '6px 0 0' }}>Nota de administración: {solicitud.comentario_admin}</p>
              )}
            </div>
          )}

          {error && <div className="srm-error">{error}</div>}
        </div>

        <div className="srm-foot">
          <button className="srm-btn srm-btn--cancel" onClick={onClose} disabled={busy != null}>
            Cerrar
          </button>
          {solicitud.estado === 'pendiente' && (
            <>
              <button
                className="srm-btn srm-btn--reject"
                onClick={() => resolver('rechazar')}
                disabled={busy != null}
              >
                {busy === 'rechazar' ? 'Rechazando…' : 'Rechazar'}
              </button>
              <button
                className="srm-btn srm-btn--approve"
                onClick={() => resolver('aprobar')}
                disabled={busy != null}
              >
                {busy === 'aprobar'
                  ? 'Aplicando…'
                  : solicitud.accion === 'editar'
                    ? 'Aprobar y aplicar cambios'
                    : 'Aprobar baja'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
