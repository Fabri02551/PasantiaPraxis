import { useCallback, useEffect, useMemo, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout/AdminLayout'
import type { AdminView } from '../../components/AdminSidebar/AdminSidebar'
import { Paginador } from '../../../core/components/Paginador/Paginador'
import { VisitaDetalleContenido } from '../../components/VisitaDetalle/VisitaDetalleCard'
import {
  destinoDeVisita,
  esRealizada,
  fechaCorta,
  fechaDeVisita,
  formatEntero,
  formatMoney,
  getAnalyticsSnapshot,
  nombreVisitadorPorId,
  opcionesMeses,
  resumenDeVisita,
  type AnalyticsSnapshot,
} from '../../../core/utils/analytics'
import type { VisitaBE } from '../../../core/services/visita.service'
import './VisitasAdmin.css'

interface Props {
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
}

const MESES = opcionesMeses(18)
const PAGE_SIZE = 12

export const VisitasAdminView: React.FC<Props> = ({ currentView, onNavigate, onLogout }) => {
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [mes, setMes] = useState('all')
  const [visitador, setVisitador] = useState('all')
  const [estado, setEstado] = useState('all')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<VisitaBE | null>(null)

  const cargar = useCallback(async () => {
    setLoading(true)
    try {
      setSnapshot(await getAnalyticsSnapshot())
    } catch {
      setSnapshot(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const visitadores = snapshot?.visitadores ?? []

  const filas = useMemo(() => {
    if (!snapshot) return []
    const q = search.trim().toLowerCase()
    return snapshot.visitas
      .map((v) => ({
        visita: v,
        resumen: resumenDeVisita(snapshot, v),
        destino: destinoDeVisita(snapshot, v),
        visitador: nombreVisitadorPorId(snapshot, v.id_visitador),
      }))
      .filter(({ visita, destino, visitador: nombreVis }) => {
        if (visitador !== 'all' && String(visita.id_visitador) !== visitador) return false
        if (estado === 'realizada' && !esRealizada(visita)) return false
        if (estado === 'pendiente' && esRealizada(visita)) return false
        if (mes !== 'all') {
          const d = fechaDeVisita(visita)
          if (!d) return false
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
          if (key !== mes) return false
        }
        if (!q) return true
        return [destino.nombre, destino.subtitulo, destino.direccion, nombreVis].some((x) =>
          x.toLowerCase().includes(q),
        )
      })
      .sort((a, b) => (fechaDeVisita(b.visita)?.getTime() ?? 0) - (fechaDeVisita(a.visita)?.getTime() ?? 0))
  }, [snapshot, search, visitador, estado, mes])

  const totalPages = Math.max(1, Math.ceil(filas.length / PAGE_SIZE))
  const pageRows = filas.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  useEffect(() => { setPage(1) }, [search, visitador, estado, mes])

  const totales = useMemo(() => {
    const base = filas.reduce(
      (acc, f) => {
        acc.boletas += f.resumen.boletas
        acc.ventas += f.resumen.ventas
        acc.pacientes += f.resumen.pacientes
        acc.ingresos += f.resumen.ingresos
        return acc
      },
      { boletas: 0, ventas: 0, pacientes: 0, ingresos: 0 },
    )
    return base
  }, [filas])

  if (selected && snapshot) {
    return (
      <VisitaDetalleAdmin
        snapshot={snapshot}
        visita={selected}
        currentView={currentView}
        onNavigate={onNavigate}
        onLogout={onLogout}
        onBack={() => setSelected(null)}
      />
    )
  }

  return (
    <AdminLayout currentView={currentView} onNavigate={onNavigate} onLogout={onLogout} title="Registros">
      <div className="via-head">
        <div>
          <h2 className="via-title">Historial de visitas y registros</h2>
          <p className="via-sub">Consulta todas las visitas, su resultado comercial y la evidencia de ubicación.</p>
        </div>
        <label className="via-month">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
          <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
            <option value="all">Todos los meses</option>
            {MESES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
      </div>

      <div className="via-summary">
        <div><span>Visitas encontradas</span><strong>{formatEntero(filas.length)}</strong></div>
        <div><span>Cantidad de ítems vendidos</span><strong>{formatEntero(totales.boletas)}</strong></div>
        <div><span>Ventas</span><strong>{formatEntero(totales.ventas)}</strong></div>
        <div><span>Pacientes enviados</span><strong>{formatEntero(totales.pacientes)}</strong></div>
        <div><span>Ingresos</span><strong>{formatMoney(totales.ingresos)}</strong></div>
      </div>

      <div className="via-toolbar">
        <div className="via-search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar médico, institución o visitador..." />
        </div>
        <select className="via-select" value={visitador} onChange={(e) => setVisitador(e.target.value)} aria-label="Visitador">
          <option value="all">Todos los visitadores</option>
          {visitadores.map((v) => (
            <option key={v.persona_id} value={String(v.persona_id)}>
              {[v.nombre, v.primer_apellido, v.segundo_apellido].filter(Boolean).join(' ')}
            </option>
          ))}
        </select>
        <select className="via-select" value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado">
          <option value="all">Todos los estados</option>
          <option value="realizada">Completadas</option>
          <option value="pendiente">Pendientes</option>
        </select>
      </div>

      <div className="via-result">
        {loading ? 'Cargando registros…' : `${formatEntero(filas.length)} registros · más recientes primero`}
      </div>

      <div className="via-card">
        <div className="via-table-wrap">
          <table className="via-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Visitador</th>
                <th>Médico / institución</th>
                <th>Cantidad de ítems vendidos</th>
                <th>Ventas</th>
                <th>Pacientes</th>
                <th>Ingresos</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map(({ visita, resumen, destino, visitador: nombreVis }) => {
                const realizada = esRealizada(visita)
                return (
                  <tr key={visita.id}>
                    <td className="via-date">{fechaCorta(visita)}</td>
                    <td>{nombreVis}</td>
                    <td>
                      <span className="via-destino">{destino.nombre}</span>
                      <small>{destino.subtitulo}</small>
                    </td>
                    <td>{formatEntero(resumen.boletas)}</td>
                    <td>{formatEntero(resumen.ventas)}</td>
                    <td>{formatEntero(resumen.pacientes)}</td>
                    <td className="via-money">{formatMoney(resumen.ingresos)}</td>
                    <td>
                      <span className={`via-status ${realizada ? 'via-status--ok' : 'via-status--pending'}`}>
                        <i />
                        {realizada ? 'Completada' : 'Pendiente'}
                      </span>
                    </td>
                    <td><button className="via-btn-see" onClick={() => setSelected(visita)}>Ver</button></td>
                  </tr>
                )
              })}
              {!loading && pageRows.length === 0 && (
                <tr><td colSpan={9} className="via-empty">No se encontraron visitas con los filtros seleccionados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="via-table-foot">
          <span>Mostrando {pageRows.length} de {formatEntero(filas.length)} registros</span>
          <Paginador page={page} totalPages={totalPages} onPage={(p) => setPage(p)} loading={loading} />
        </div>
      </div>
    </AdminLayout>
  )
}

interface DetalleProps {
  snapshot: AnalyticsSnapshot
  visita: VisitaBE
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
  onBack: () => void
}

export const VisitaDetalleAdmin: React.FC<DetalleProps> = ({
  snapshot,
  visita,
  currentView,
  onNavigate,
  onLogout,
  onBack,
}) => (
  <AdminLayout currentView={currentView} onNavigate={onNavigate} onLogout={onLogout} title="Detalle del Registro">
    <button className="via-back" onClick={onBack}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
      Volver a Registros
    </button>
    <div className="via-detail-shell">
      <VisitaDetalleContenido snapshot={snapshot} visita={visita} />
    </div>
  </AdminLayout>
)

export default VisitasAdminView
