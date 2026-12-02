import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SidebarMenu } from '../../components/SidebarMenu/SidebarMenu'
import { Paginador } from '../../../core/components/Paginador/Paginador'
import { Toast } from '../../../core/components/Toast/Toast'
import { MedicoFormModal, medicoFormDesde } from '../../../core/components/MedicoFormModal/MedicoFormModal'
import { ColumnChart } from '../../../admin/components/Charts/Charts'
import { medicoService, type MedicoBE } from '../../../core/services/medico.service'
import { personaService, type Persona } from '../../../core/services/persona.service'
import { especialidadService, type Especialidad } from '../../../core/services/especialidad.service'
import { visitaService, type VisitaBE, type VisitaLaboratorioResumenBE } from '../../../core/services/visita.service'
import type { VentaBE } from '../../../core/services/venta.service'
import { authService, type CurrentUser } from '../../../auth/services/auth.service'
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
  ultimaVisitaDeMedico,
  type AnalyticsSnapshot,
  type EstadoVentas,
  type FuenteComercial,
} from '../../../core/utils/analytics'
import { displayMedico } from '../../../core/utils/medicoPrefix'
import { hospitalFromDireccion, normalizeUbicaciones } from '../../../core/utils/medicoDireccion'
import type { VisitaACompletar } from '../CompletarVisita/CompletarVisita'
import './Medicos.css'

type View = 'home' | 'registro' | 'calendario' | 'planificador' | 'planificador-anual' | 'perfil' | 'notificaciones' | 'medicos' | 'instituciones' | 'comentarios' | 'historial' | 'cartera' | 'completar-visita'

interface Props {
  onNavigate: (view: View) => void
  currentView: View
  onLogout: () => void
  onCompletar?: (visita: VisitaACompletar) => void
}

type Medico = {
  id: string
  nombre: string
  primerApellido?: string
  segundoApellido?: string
  sexo?: string
  matricula?: string
  especialidad: string
  hospital: string
  visitadorAsignado: string | null
  clasificacion: number
  ubicaciones?: ReturnType<typeof normalizeUbicaciones>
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

const MESES = opcionesMeses(18)
const PAGE_SIZE = 20

export const MedicosView: React.FC<Props> = ({ onNavigate, currentView, onLogout, onCompletar }) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [committedQ, setCommittedQ] = useState('')
  const [medicos, setMedicos] = useState<Medico[]>([])
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detalle, setDetalle] = useState<DetalleMedico | null>(null)
  const [detalleLoading, setDetalleLoading] = useState(false)
  const [mes, setMes] = useState(mesActual())
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [completando, setCompletando] = useState(false)
  const [me, setMe] = useState<CurrentUser | null>(null)
  const [especialidades, setEspecialidades] = useState<Especialidad[]>([])
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)
  const reqRef = useRef(0)

  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4200)
  }, [])

  useEffect(() => {
    authService.getMe().then(setMe).catch(() => setMe(null))
  }, [])

  useEffect(() => {
    especialidadService.list()
      .then((data) => setEspecialidades(Array.isArray(data) ? data : []))
      .catch(() => setEspecialidades([]))
  }, [])

  const load = useCallback(async (pageNum: number, q: string) => {
    const reqId = ++reqRef.current
    setLoading(true)
    try {
      const data = await medicoService.page({ page: pageNum, limit: PAGE_SIZE, q: q || undefined })
      const items = Array.isArray(data.items) ? data.items : []

      const visitorIdsFaltantes = [
        ...new Set(
          items
            .filter((b) => b.visitador_id != null && !b.visitador_nombre)
            .map((b) => b.visitador_id as number),
        ),
      ]
      const visitorEntries = visitorIdsFaltantes.length > 0
        ? await Promise.all(
            visitorIdsFaltantes.map(async (id) => [id, await personaService.getById(id).catch(() => null)] as const),
          )
        : []
      const visitorMap = new Map<number, Persona | null>(visitorEntries)

      const mapped: Medico[] = await Promise.all(items.map(async (b) => {
        let nombre = b.nombre || ''
        let primerApellido = b.primer_apellido || ''
        let segundoApellido = b.segundo_apellido || ''
        let sexo: string | undefined = b.sexo || undefined
        if (!nombre) {
          try {
            const p = await personaService.getById(b.persona_id)
            nombre = p.nombre || `Médico ${b.matricula || b.persona_id}`
            primerApellido = p.primer_apellido || ''
            segundoApellido = p.segundo_apellido || ''
            sexo = p.sexo || undefined
          } catch {
            nombre = `Médico ${b.matricula || b.persona_id}`
          }
        }
        const visitorPersona = b.visitador_id != null ? visitorMap.get(b.visitador_id) ?? null : null
        const visitadorAsignado =
          b.visitador_nombre ||
          (visitorPersona
            ? [visitorPersona.nombre, visitorPersona.primer_apellido, visitorPersona.segundo_apellido].filter(Boolean).join(' ')
            : null)
        return {
          id: String(b.persona_id),
          nombre,
          primerApellido,
          segundoApellido,
          sexo,
          matricula: b.matricula || '',
          especialidad: String(b.especialidad_id ?? 'General'),
          hospital: hospitalFromDireccion(b.direccion) || 'Sin institución',
          visitadorAsignado,
          clasificacion: b.clasificacion ?? 0,
          ubicaciones: normalizeUbicaciones(b.direccion),
        }
      }))

      if (reqRef.current !== reqId) return
      setMedicos(mapped)
      setTotal(data.total)
      setTotalPages(Math.max(1, Math.ceil(data.total / PAGE_SIZE)))
      setPage(data.page)
    } catch (err) {
      if (reqRef.current !== reqId) return
      console.warn('[Medicos] API no disponible', err)
      setMedicos([])
      setTotal(0)
      setTotalPages(1)
    } finally {
      if (reqRef.current === reqId) setLoading(false)
    }
  }, [])

  useEffect(() => { load(1, committedQ) }, [committedQ, load])

  useEffect(() => {
    const v = search.trim()
    const t = setTimeout(() => setCommittedQ((prev) => (prev === v ? prev : v)), 350)
    return () => clearTimeout(t)
  }, [search])

  const abrirDetalle = useCallback(async (id: number) => {
    setSelectedId(String(id))
    setDetalle(null)
    setDetalleLoading(true)
    setMes(mesActual())
    try {
      const data = await getDetalleMedicoVisitador(id)
      setDetalle(data as DetalleMedico)
      const claves = data.visitas
        .filter(esRealizada)
        .map((v) => fechaDeVisitaReal(v))
        .filter((d): d is Date => d != null)
        .map(mesKey)
        .sort()
      setMes(claves[claves.length - 1] ?? mesActual())
    } catch (err) {
      console.warn('[Medicos] detalle no disponible', err)
      showToast('No se pudo cargar el detalle del médico', 'error')
    } finally {
      setDetalleLoading(false)
    }
  }, [showToast])

  const recargarDetalle = useCallback(async () => {
    const id = Number(selectedId)
    if (!Number.isFinite(id)) return
    const data = await getDetalleMedicoVisitador(id)
    setDetalle(data as DetalleMedico)
  }, [selectedId])

  const snapshot = useMemo<AnalyticsSnapshot | null>(() => {
    if (!detalle?.medico) return null
    const personas = new Map<number, Persona>()
    if (detalle.persona) personas.set(detalle.medico.persona_id, detalle.persona)
    if (detalle.visitador && detalle.medico.visitador_id != null) {
      personas.set(detalle.medico.visitador_id, detalle.visitador)
    }
    const medicos = new Map<number, MedicoBE>([[detalle.medico.persona_id, detalle.medico]])
    const especialidades = new Map<number, { id: number; nombre: string; codigo: string; status: boolean }>()
    if (detalle.especialidad) especialidades.set(detalle.especialidad.id, detalle.especialidad)
    return {
      visitas: detalle.visitas,
      labs: detalle.labs,
      ventas: detalle.ventas,
      ventasFuente: detalle.ventasFuente,
      ventasEstado: detalle.ventasEstado,
      personas,
      medicos,
      visitadores: [],
      especialidades,
      instituciones: new Map(),
    }
  }, [detalle])

  const medicoId = selectedId != null ? Number(selectedId) : null
  const usaVentas = snapshot?.ventasFuente === 'sales'
  const metrica = useMemo(
    () => (snapshot && medicoId != null ? metricasDeMedico(snapshot, medicoId, mes) : null),
    [snapshot, medicoId, mes],
  )
  const ultima = useMemo(
    () => (snapshot && medicoId != null ? ultimaVisitaDeMedico(snapshot, medicoId) : null),
    [snapshot, medicoId],
  )

  const nombreCompleto = (m: Medico) =>
    `${m.nombre} ${m.primerApellido || ''}${m.segundoApellido ? ' ' + m.segundoApellido : ''}`.trim()

  const completarVisita = async () => {
    if (!detalle?.medico || !onCompletar || completando) return
    setCompletando(true)
    try {
      let usuario = me
      if (!usuario?.persona_id) {
        usuario = await authService.getMe()
        setMe(usuario)
      }
      if (!usuario?.persona_id) throw new Error('No se pudo identificar al visitador de la sesión.')

      const pendiente = [...detalle.visitas]
        .filter((v) => v.id_visitador === usuario.persona_id && !esRealizada(v))
        .sort((a, b) => {
          const da = new Date(a.fecha_visita_tentativa ?? a.fecha_visita ?? 0).getTime()
          const db = new Date(b.fecha_visita_tentativa ?? b.fecha_visita ?? 0).getTime()
          return da - db
        })[0]

      let visita = pendiente
      if (!visita) {
        const ubic = normalizeUbicaciones(detalle.medico.direccion)[0]
        visita = await visitaService.crear({
          id_visitador: usuario.persona_id,
          id_medico: detalle.medico.persona_id,
          extraordinaria: true,
          ubicacion_destino_id: ubic?.id ?? null,
        })
      }

      const p = detalle.persona
      const nombre = nombreMedico(p, `Médico #${detalle.medico.persona_id}`)
      const esp = snapshot ? especialidadPorMedico(snapshot, detalle.medico) : '—'
      const inst = institucionDeMedico(detalle.medico)
      const dir = direccionPrincipal(detalle.medico)

      onCompletar({
        visitaId: visita.id,
        id: String(visita.id),
        company: nombre,
        detail: [esp, inst].filter((x) => x && x !== '—').join(' · '),
        addr: dir,
        time: '—',
        dateLabel: pendiente && pendiente.fecha_visita_tentativa
          ? new Date(pendiente.fecha_visita_tentativa).toLocaleDateString('es-BO')
          : undefined,
        medico: {
          nombre,
          especialidad: esp === '—' ? '' : esp,
          hospital: inst === 'Sin institución' ? dir : inst,
          phone: p?.telefono || '',
        },
        contact: '',
        phone: p?.telefono || '',
        status: 'Por visitar',
      })
    } catch (err) {
      showToast(`No se pudo iniciar la visita ✗ ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setCompletando(false)
    }
  }

  const eliminarMedico = async () => {
    if (!detalle?.medico || deleteBusy) return
    setDeleteBusy(true)
    try {
      await medicoService.remove(detalle.medico.persona_id)
      showToast('Médico eliminado ✓', 'success')
      setDeleting(false)
      setSelectedId(null)
      setDetalle(null)
      load(page, committedQ)
    } catch (err) {
      showToast(`No se eliminó ✗ ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  // ---------------------------------------------------------------------
  // Detalle
  // ---------------------------------------------------------------------
  if (selectedId != null) {
    const m = detalle?.medico
    const p = detalle?.persona
    const nombre = m ? nombreMedico(p, `Médico #${m.persona_id}`) : 'Médico'
    const activo = m?.status !== false

    return (
      <div className="medicos-page">
        <header className="medicos-header medicos-header--detail">
          <button className="detail-back" onClick={() => { setSelectedId(null); setDetalle(null) }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
            Volver
          </button>
          <h1 className="header-title">Detalle del médico</h1>
          <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
          </button>
        </header>

        <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

        <div className="medicos-content medicos-content--detail">
          {detalleLoading || !m || !snapshot ? (
            <div className="medmed-loading">Cargando información del médico…</div>
          ) : (
            <>
              <p className="medmed-example">Información real · {etiquetaMesCorta(mes)}</p>

              <section className="medmed-card">
                <div className="medmed-top">
                  <div>
                    <h2 className="medmed-name">{nombre}</h2>
                    <p className="medmed-espec">{especialidadPorMedico(snapshot, m)}</p>
                    <p className="medmed-inst">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 21h18" /><path d="M5 21V7l7-4 7 4v14" /><path d="M9 21v-5h6v5" /></svg>
                      {institucionDeMedico(m)}
                    </p>
                  </div>
                  <span className={`medmed-active ${activo ? 'medmed-active--ok' : 'medmed-active--off'}`}>
                    <i />
                    {activo ? 'Activo' : 'Inactivo'}
                  </span>
                </div>

                <div className="medmed-meta">
                  <div>
                    <span>Teléfono</span>
                    <strong>{p?.telefono || '—'}</strong>
                  </div>
                  <div>
                    <span>Correo electrónico</span>
                    <strong>{p?.correo || '—'}</strong>
                  </div>
                  <div>
                    <span>Visitador asignado</span>
                    <strong>{nombreVisitadorPorId(snapshot, m.visitador_id)}</strong>
                  </div>
                  <div>
                    <span>Horario de atención</span>
                    <strong>{horarioDeMedico(m)}</strong>
                  </div>
                  <div className="medmed-meta-full">
                    <span>Dirección de atención</span>
                    <strong>{direccionPrincipal(m)}</strong>
                  </div>
                </div>

                <div className="medmed-actions">
                  <button className="medmed-btn medmed-btn--complete" onClick={completarVisita} disabled={completando || !onCompletar}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M20 6L9 17l-5-5" /></svg>
                    {completando ? 'Preparando…' : 'Completar visita'}
                  </button>
                  <button className="medmed-btn medmed-btn--edit" onClick={() => setEditing(true)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                    Editar
                  </button>
                  <button className="medmed-btn medmed-btn--delete" onClick={() => setDeleting(true)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
                    Eliminar
                  </button>
                </div>
              </section>

              <div className="medmed-stats-head">
                <h3>Estadísticas del mes</h3>
                <label className="medmed-month">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                  <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
                    {MESES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </select>
                </label>
              </div>

              <div className="medmed-kpis">
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>N.° de boletas</span><i /></div>
                  <strong>{formatEntero(metrica?.papeletas ?? 0)}</strong>
                  <small>{usaVentas ? 'Ítems de venta' : 'Estudios solicitados'}</small>
                </div>
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>N.° de ventas</span><i /></div>
                  <strong>{formatEntero(metrica?.ventas ?? 0)}</strong>
                  <small>{usaVentas ? 'Órdenes de venta' : 'Visitas con estudio'}</small>
                </div>
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>Frecuencia de visitas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.visitas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.visitas ?? 0)} visitas en el mes</small>
                </div>
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>Ingresos</span><i /></div>
                  <strong>{formatMoney(metrica?.ingresos ?? 0)}</strong>
                  <small>{usaVentas ? 'Sincronizado con ventas' : 'Pesos · estimación CRM'}</small>
                </div>
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>Frecuencia de ventas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.ventas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.ventas ?? 0)} ventas en el mes</small>
                </div>
                <div className="medmed-kpi">
                  <div className="medmed-kpi-head"><span>Pacientes enviados</span><i /></div>
                  <strong>{formatEntero(metrica?.pacientes ?? 0)}</strong>
                  <small>{usaVentas ? 'Pacientes únicos' : 'Total del mes'}</small>
                </div>
              </div>

              <section className="medmed-card medmed-chart-card">
                <h4>Evolución de ingresos</h4>
                <ColumnChart
                  data={(metrica?.porSemana ?? []).map((x) => ({ label: x.label, value: x.ingresos }))}
                  formatValue={(n) => formatMoney(n)}
                  height={210}
                  color="#0e9a9e"
                />
                <p className="medmed-chart-foot">Ingresos del período · Total del mes: {formatMoney(metrica?.ingresos ?? 0)}</p>
              </section>

              <section className="medmed-card medmed-last">
                <h4>Última visita</h4>
                {ultima ? (
                  <div className="medmed-last-row">
                    <span className="medmed-last-icon">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                    </span>
                    <div>
                      <strong>{fechaHoraCorta(ultima)}</strong>
                      <span>{nombreVisitadorPorId(snapshot, ultima.id_visitador)} · Completada</span>
                    </div>
                  </div>
                ) : (
                  <p className="medmed-empty">Este médico todavía no tiene visitas realizadas.</p>
                )}
              </section>
            </>
          )}
        </div>

        {selectedId && detalle?.medico && editing && (
          <MedicoFormModal
            mode="edit"
            initial={medicoFormDesde(detalle.medico, detalle.persona, descripcionDeMedico(detalle.medico))}
            onClose={() => setEditing(false)}
            onSaved={() => {
              setEditing(false)
              showToast('Médico actualizado ✓', 'success')
              recargarDetalle()
            }}
          />
        )}

        {deleting && (
          <div className="medmed-overlay" onClick={() => !deleteBusy && setDeleting(false)}>
            <div className="medmed-confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
              <h3>Eliminar médico</h3>
              <p>¿Eliminar a <strong>{nombre}</strong>?</p>
              <p className="medmed-confirm-hint">El médico dejará de aparecer en tu cartera activa.</p>
              <div className="medmed-confirm-actions">
                <button className="medmed-btn-cancel" onClick={() => setDeleting(false)} disabled={deleteBusy}>Cancelar</button>
                <button className="medmed-btn medmed-btn--delete" onClick={eliminarMedico} disabled={deleteBusy}>
                  {deleteBusy ? 'Eliminando…' : 'Eliminar'}
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    )
  }

  // ---------------------------------------------------------------------
  // Lista
  // ---------------------------------------------------------------------
  return (
    <div className="medicos-page">
      <header className="medicos-header">
        <button className="icon-btn" aria-label="Menú" onClick={() => setMenuOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
        </button>
        <h1 className="header-title">Médicos</h1>
        <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        </button>
      </header>

      <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

      <div className="medicos-content">
        <div className="medicos-search-wrap">
          <svg className="medicos-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input className="medicos-search-input" placeholder="Buscar médico o especialidad..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        <div className="medicos-subheader">
          <span className="medicos-subtitle">Todos los médicos registrados</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="medicos-count">{total} resultados</span>
            <button className="medicos-new-btn" onClick={() => setCreating(true)}>+ Nuevo</button>
          </div>
        </div>

        {loading && <p className="medicos-loading">Cargando...</p>}

        <ul className="medicos-list">
          {medicos.map((m) => (
            <li key={m.id} className="medico-card" onClick={() => abrirDetalle(Number(m.id))} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && abrirDetalle(Number(m.id))}>
              <div className="medico-info">
                <span className="medico-nombre">{displayMedico(m.sexo, nombreCompleto(m))}</span>
                <span className="medico-especialidad">
                  {especialidades.find((e) => String(e.id) === m.especialidad)?.nombre
                    || (m.especialidad !== 'General' ? `Especialidad ${m.especialidad}` : 'General')}
                </span>
                <span className="medico-hospital"><span className="medico-hospital-dot" />{m.hospital}</span>
                <span className={`medico-visitador ${m.visitadorAsignado ? 'asignado' : 'no-asignado'}`}>
                  {m.visitadorAsignado ? `Visitador: ${m.visitadorAsignado}` : 'Sin visitador asignado'}
                </span>
              </div>
              <span className="medico-chevron">›</span>
            </li>
          ))}
        </ul>

        <Paginador page={page} totalPages={totalPages} onPage={(p) => p >= 1 && p <= totalPages && load(p, committedQ)} loading={loading} />

        {!loading && medicos.length === 0 && (
          <p className="medicos-empty">{total === 0 ? 'No hay médicos registrados' : 'No se encontraron médicos'}</p>
        )}
      </div>

      {creating && (
        <MedicoFormModal
          mode="create"
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false)
            showToast('Médico registrado ✓', 'success')
            load(1, '')
          }}
        />
      )}

      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}

export const VisitadorMedicos = MedicosView
