import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout/AdminLayout'
import type { AdminView } from '../../components/AdminSidebar/AdminSidebar'
import { Paginador } from '../../../core/components/Paginador/Paginador'
import { Toast } from '../../../core/components/Toast/Toast'
import { MedicoFormModal, medicoFormDesde } from '../../../core/components/MedicoFormModal/MedicoFormModal'
import { medicoService } from '../../../core/services/medico.service'
import {
  descripcionDeMedico,
  especialidadPorMedico,
  etiquetaMesCorta,
  formatEntero,
  formatMoney,
  getAnalyticsSnapshot,
  invalidarAnalytics,
  mesActual,
  opcionesMeses,
  resumenMedicos,
  type AnalyticsSnapshot,
  type ResumenMedico,
  ultimoMesConVisitas,
} from '../../../core/utils/analytics'
import { MedicoDetalleAdmin } from './MedicoDetalle'
import './MedicosAdmin.css'

interface Props {
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
}

const MESES = opcionesMeses(18)
const PAGE_SIZE = 12

export const MedicosAdminView: React.FC<Props> = ({ currentView, onNavigate, onLogout }) => {
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [especialidad, setEspecialidad] = useState('all')
  const [visitador, setVisitador] = useState('all')
  const [mes, setMes] = useState(mesActual())
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<ResumenMedico | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)
  const mesAuto = useRef(false)

  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4200)
  }, [])

  const cargar = useCallback(async (force = false) => {
    setLoading(true)
    try {
      if (force) invalidarAnalytics()
      setSnapshot(await getAnalyticsSnapshot(force))
    } catch {
      setSnapshot(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  useEffect(() => {
    if (!snapshot || mesAuto.current) return
    mesAuto.current = true
    setMes(ultimoMesConVisitas(snapshot))
  }, [snapshot])

  const todos = useMemo(
    () => (snapshot ? resumenMedicos(snapshot, mes) : []),
    [snapshot, mes],
  )

  const especialidades = useMemo(() => {
    const set = new Set<string>()
    if (snapshot) {
      snapshot.medicos.forEach((m) => {
        set.add(especialidadPorMedico(snapshot, m))
      })
    }
    return [...set].filter((x) => x !== '—').sort((a, b) => a.localeCompare(b))
  }, [snapshot])

  const visitadores = snapshot?.visitadores ?? []

  const filtrados = useMemo(() => {
    const q = search.trim().toLowerCase()
    return todos
      .filter((r) => {
        if (especialidad !== 'all' && r.especialidad !== especialidad) return false
        if (visitador !== 'all' && String(r.visitadorId ?? '') !== visitador) return false
        if (!q) return true
        const medico = snapshot?.medicos.get(r.id)
        return [
          r.nombre,
          r.especialidad,
          r.institucion,
          r.visitador,
          medico?.matricula ?? '',
        ].some((x) => x.toLowerCase().includes(q))
      })
      .sort((a, b) => b.metrica.visitas - a.metrica.visitas || b.metrica.ingresos - a.metrica.ingresos || a.nombre.localeCompare(b.nombre))
  }, [todos, search, especialidad, visitador, snapshot])

  const totalPages = Math.max(1, Math.ceil(filtrados.length / PAGE_SIZE))
  const pageRows = filtrados.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  useEffect(() => { setPage(1) }, [search, especialidad, visitador, mes])

  const topIngresos = useMemo(
    () => [...todos].sort((a, b) => b.metrica.ingresos - a.metrica.ingresos)[0] ?? null,
    [todos],
  )
  const topVisitas = useMemo(
    () => [...todos].sort((a, b) => b.metrica.visitas - a.metrica.visitas)[0] ?? null,
    [todos],
  )

  const editingMedico = editingId != null ? snapshot?.medicos.get(editingId) ?? null : null
  const editingPersona = editingId != null ? snapshot?.personas.get(editingId) ?? null : null

  const limpiarFiltros = () => {
    setSearch('')
    setEspecialidad('all')
    setVisitador('all')
  }

  const handleDelete = async () => {
    if (!deleting || deleteBusy) return
    setDeleteBusy(true)
    setDeleteError('')
    try {
      await medicoService.remove(deleting.id)
      invalidarAnalytics()
      showToast(`Médico eliminado ✓ ${deleting.nombre}`, 'success')
      setDeleting(null)
      await cargar(true)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  if (selectedId != null) {
    return (
      <MedicoDetalleAdmin
        medicoId={selectedId}
        currentView={currentView}
        onNavigate={onNavigate}
        onLogout={onLogout}
        onBack={() => setSelectedId(null)}
        onDeleted={() => { setSelectedId(null); cargar(true) }}
      />
    )
  }

  return (
    <AdminLayout currentView={currentView} onNavigate={onNavigate} onLogout={onLogout} title="Médicos">
      <div className="ma-head">
        <div>
          <h2 className="ma-title">Lista de Médicos</h2>
          <p className="ma-sub">Consulta la actividad comercial y administra los médicos registrados.</p>
        </div>
        <button className="ma-btn-register" onClick={() => setCreating(true)}>+ Registrar Médico</button>
      </div>

      <div className="ma-kpis">
        <div className="ma-kpi">
          <span className="ma-kpi-label">Médicos registrados</span>
          <div className="ma-kpi-main">
            <strong>{loading ? '—' : formatEntero(todos.length)}</strong>
            <span className="ma-kpi-accent">{especialidades.length} especialidades</span>
          </div>
        </div>
        <div className="ma-kpi">
          <span className="ma-kpi-label">Mayores ingresos · {etiquetaMesCorta(mes)}</span>
          <div className="ma-kpi-main">
            <strong className="ma-kpi-name">{topIngresos?.nombre ?? 'Sin datos'}</strong>
            <span className="ma-kpi-accent">{formatMoney(topIngresos?.metrica.ingresos ?? 0)}</span>
          </div>
        </div>
        <div className="ma-kpi">
          <span className="ma-kpi-label">Más visitada · {etiquetaMesCorta(mes)}</span>
          <div className="ma-kpi-main">
            <strong className="ma-kpi-name">{topVisitas?.nombre ?? 'Sin datos'}</strong>
            <span className="ma-kpi-accent">{formatEntero(topVisitas?.metrica.visitas ?? 0)} visitas</span>
          </div>
        </div>
      </div>

      <div className="ma-toolbar">
        <div className="ma-search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar médico, especialidad o institución..." />
        </div>
        <select className="ma-select" value={especialidad} onChange={(e) => setEspecialidad(e.target.value)} aria-label="Especialidad">
          <option value="all">Todas las especialidades</option>
          {especialidades.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <select className="ma-select" value={visitador} onChange={(e) => setVisitador(e.target.value)} aria-label="Visitador">
          <option value="all">Todos los visitadores</option>
          {visitadores.map((v) => (
            <option key={v.persona_id} value={String(v.persona_id)}>
              {[v.nombre, v.primer_apellido, v.segundo_apellido].filter(Boolean).join(' ')}
            </option>
          ))}
        </select>
        <label className="ma-month">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
          <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
            {MESES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
      </div>

      <div className="ma-result-line">
        <span>{loading ? 'Cargando médicos…' : `${formatEntero(filtrados.length)} médicos encontrados`}</span>
        <span className="ma-result-date">Datos de {etiquetaMesCorta(mes)}{especialidad !== 'all' || visitador !== 'all' || search ? ' · filtros activos' : ''}</span>
      </div>

      <div className="ma-card">
        <div className="ma-table-wrap">
          <table className="ma-table">
            <thead>
              <tr>
                <th>Médico / Institución</th>
                <th>Visitador asignado</th>
                <th>Actividad del mes</th>
                <th>Ingresos</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                const medico = snapshot?.medicos.get(r.id)
                return (
                  <tr key={r.id}>
                    <td>
                      <button className="ma-name-button" onClick={() => setSelectedId(r.id)}>
                        <span className="ma-doctor-name">{r.nombre}</span>
                        <span className="ma-doctor-specialty">{r.especialidad}</span>
                        <span className="ma-doctor-inst">{r.institucion}</span>
                      </button>
                    </td>
                    <td>
                      <span className={r.visitadorId != null ? 'ma-visitor' : 'ma-visitor ma-visitor--none'}>
                        {r.visitadorId != null ? r.visitador : 'Sin asignar'}
                      </span>
                    </td>
                    <td>
                      <div className="ma-activity">
                        <strong>{formatEntero(r.metrica.visitas)} visitas</strong>
                        <span>{formatEntero(r.metrica.ventas)} ventas · {formatEntero(r.metrica.papeletas)} ítems vendidos</span>
                      </div>
                    </td>
                    <td className="ma-income">{formatMoney(r.metrica.ingresos)}</td>
                    <td>
                      <div className="ma-actions">
                        <button className="ma-btn ma-btn--see" onClick={() => setSelectedId(r.id)}>Ver</button>
                        <button className="ma-btn ma-btn--edit" onClick={() => setEditingId(r.id)}>Editar</button>
                        <button className="ma-btn ma-btn--delete" onClick={() => { setDeleteError(''); setDeleting(r) }}>Eliminar</button>
                      </div>
                      {medico?.matricula && <span className="ma-matricula">{medico.matricula}</span>}
                    </td>
                  </tr>
                )
              })}
              {!loading && pageRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="ma-empty">
                    No se encontraron médicos con los filtros seleccionados.
                    {(search || especialidad !== 'all' || visitador !== 'all') && (
                      <button className="ma-clear" onClick={limpiarFiltros}>Limpiar filtros</button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="ma-table-foot">
          <span>Mostrando {pageRows.length} de {formatEntero(filtrados.length)} médicos</span>
          <Paginador page={page} totalPages={totalPages} onPage={(p) => setPage(p)} loading={loading} />
        </div>
      </div>

      {creating && snapshot && (
        <MedicoFormModal
          mode="create"
          visitadores={snapshot.visitadores}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false)
            showToast('Médico registrado ✓', 'success')
            cargar(true)
          }}
        />
      )}

      {editingMedico && snapshot && (
        <MedicoFormModal
          mode="edit"
          initial={medicoFormDesde(editingMedico, editingPersona, descripcionDeMedico(editingMedico))}
          visitadores={snapshot.visitadores}
          onClose={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null)
            showToast('Médico actualizado ✓', 'success')
            cargar(true)
          }}
        />
      )}

      {deleting && (
        <div className="ma-overlay" onClick={() => !deleteBusy && setDeleting(null)}>
          <div className="ma-confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Confirmar eliminación</h3>
            <p>¿Eliminar a <strong>{deleting.nombre}</strong>?</p>
            <p className="ma-confirm-hint">La baja es lógica: el médico deja de aparecer en la cartera activa.</p>
            {deleteError && <div className="ma-error">{deleteError}</div>}
            <div className="ma-confirm-actions">
              <button className="ma-btn" onClick={() => setDeleting(null)} disabled={deleteBusy}>Cancelar</button>
              <button className="ma-btn ma-btn--delete" onClick={handleDelete} disabled={deleteBusy}>
                {deleteBusy ? 'Eliminando…' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </AdminLayout>
  )
}
