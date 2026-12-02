import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout/AdminLayout'
import type { AdminView } from '../../components/AdminSidebar/AdminSidebar'
import { Toast } from '../../../core/components/Toast/Toast'
import { MedicoFormModal, medicoFormDesde } from '../../../core/components/MedicoFormModal/MedicoFormModal'
import { VisitaDetalleContenido } from '../../components/VisitaDetalle/VisitaDetalleCard'
import { ColumnChart, GroupedColumnChart } from '../../components/Charts/Charts'
import { medicoService } from '../../../core/services/medico.service'
import {
  descripcionDeMedico,
  direccionPrincipal,
  especialidadPorMedico,
  etiquetaMesCorta,
  fechaHoraCorta,
  formatEntero,
  formatMoney,
  frecuenciaSemanal,
  getAnalyticsSnapshot,
  horarioDeMedico,
  institucionDeMedico,
  invalidarAnalytics,
  mesActual,
  metricasDeMedico,
  nombreMedico,
  nombreVisitadorPorId,
  opcionesMeses,
  resumenDeVisita,
  ultimaVisitaDeMedico,
  ultimoMesConVisitas,
  visitasDeMedico,
  type AnalyticsSnapshot,
} from '../../../core/utils/analytics'
import './MedicosAdmin.css'

interface Props {
  medicoId: number
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
  onBack: () => void
  onDeleted: () => void
}

const MESES = opcionesMeses(18)

export const MedicoDetalleAdmin: React.FC<Props> = ({
  medicoId,
  currentView,
  onNavigate,
  onLogout,
  onBack,
  onDeleted,
}) => {
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [mes, setMes] = useState(mesActual())
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [visitOpen, setVisitOpen] = useState<number | null>(null)
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)
  const mesAuto = useRef(false)

  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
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

  const medico = snapshot?.medicos.get(medicoId) ?? null
  const persona = snapshot?.personas.get(medicoId) ?? null
  const metrica = useMemo(
    () => (snapshot ? metricasDeMedico(snapshot, medicoId, mes) : null),
    [snapshot, medicoId, mes],
  )
  const ultima = useMemo(
    () => (snapshot ? ultimaVisitaDeMedico(snapshot, medicoId) : null),
    [snapshot, medicoId],
  )
  const visitas = useMemo(
    () => (snapshot ? visitasDeMedico(snapshot, medicoId) : []),
    [snapshot, medicoId],
  )
  const visitasDelMes = useMemo(
    () => visitas.filter((v) => {
      if (!v.fecha_visita) return false
      const d = new Date(v.fecha_visita)
      if (Number.isNaN(d.getTime())) return false
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      return key === mes
    }),
    [visitas, mes],
  )
  const visitaAbierta = useMemo(
    () => (snapshot && visitOpen != null ? snapshot.visitas.find((v) => v.id === visitOpen) ?? null : null),
    [snapshot, visitOpen],
  )

  const nombre = nombreMedico(persona, `Médico #${medicoId}`)
  const especialidad = snapshot ? especialidadPorMedico(snapshot, medico) : '—'
  const institucion = institucionDeMedico(medico)
  const activo = medico?.status !== false
  const usaVentas = snapshot?.ventasFuente === 'sales'
  const rows = useMemo(
    () => visitasDelMes.map((v) => ({ visita: v, resumen: snapshot ? resumenDeVisita(snapshot, v) : null })),
    [visitasDelMes, snapshot],
  )

  const handleDelete = async () => {
    if (deletingBusy) return
    setDeletingBusy(true)
    setDeleteError('')
    try {
      await medicoService.remove(medicoId)
      invalidarAnalytics()
      setDeleting(false)
      showToast(`Médico eliminado ✓ ${nombre}`, 'success')
      onDeleted()
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingBusy(false)
    }
  }

  return (
    <AdminLayout currentView={currentView} onNavigate={onNavigate} onLogout={onLogout} title="Detalle del Médico">
      <button className="md-back" onClick={onBack}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
        Volver a Médicos
      </button>

      {loading && !snapshot ? (
        <div className="md-loading">Cargando información del médico…</div>
      ) : !snapshot || !medico ? (
        <div className="md-empty-card">
          <h3>Médico no encontrado</h3>
          <p>El registro pudo haber sido eliminado o no está disponible.</p>
          <button className="md-btn md-btn--primary" onClick={onBack}>Volver a la lista</button>
        </div>
      ) : (
        <>
          <div className="md-page-head">
            <div>
              <h2 className="md-page-title">Detalle del Médico</h2>
              <p className="md-page-sub">Información comercial y actividad mensual del profesional.</p>
            </div>
            <div className="md-head-actions">
              <button className="md-btn md-btn--edit" onClick={() => setEditing(true)}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                Editar
              </button>
              <button className="md-btn md-btn--danger" onClick={() => { setDeleteError(''); setDeleting(true) }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>
                Eliminar
              </button>
            </div>
          </div>

          <section className="md-profile">
            <div className="md-profile-top">
              <div>
                <h3 className="md-name">{nombre}</h3>
                <p className="md-role">{especialidad} · {institucion}</p>
              </div>
              <span className={`md-active ${activo ? 'md-active--ok' : 'md-active--off'}`}>
                <i />
                {activo ? 'Activo' : 'Inactivo'}
              </span>
            </div>

            <div className="md-profile-grid">
              <div className="md-profile-item">
                <span>Teléfono</span>
                <strong>{persona?.telefono || '—'}</strong>
              </div>
              <div className="md-profile-item">
                <span>Dirección de atención</span>
                <strong>{direccionPrincipal(medico)}</strong>
              </div>
              <div className="md-profile-item">
                <span>Visitador asignado</span>
                <strong>{nombreVisitadorPorId(snapshot, medico.visitador_id)}</strong>
              </div>
              <div className="md-profile-item">
                <span>Correo electrónico</span>
                <strong>{persona?.correo || '—'}</strong>
              </div>
              <div className="md-profile-item">
                <span>Horario de atención</span>
                <strong>{horarioDeMedico(medico)}</strong>
              </div>
              <div className="md-profile-item">
                <span>Última visita</span>
                <strong>{ultima ? fechaHoraCorta(ultima) : 'Sin visitas registradas'}</strong>
              </div>
            </div>
          </section>

          <div className="md-section-head">
            <div>
              <h3 className="md-section-title">Estadísticas del médico</h3>
              <p className="md-section-sub">Datos del período · {etiquetaMesCorta(mes)}</p>
            </div>
            <label className="md-month-select">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
              <select value={mes} onChange={(e) => setMes(e.target.value)}>
                {MESES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
            </label>
          </div>

          <div className="md-kpis">
            <div className="md-kpi">
              <div className="md-kpi-head"><span>N.° de boletas del mes</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{formatEntero(metrica?.papeletas ?? 0)}</strong>
              <small>{usaVentas ? 'Ítems de venta' : 'Estudios solicitados'}</small>
            </div>
            <div className="md-kpi">
              <div className="md-kpi-head"><span>N.° de ventas</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{formatEntero(metrica?.ventas ?? 0)}</strong>
              <small>{usaVentas ? 'Órdenes de venta' : 'Visitas con estudio'}</small>
            </div>
            <div className="md-kpi">
              <div className="md-kpi-head"><span>Ingresos</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{formatMoney(metrica?.ingresos ?? 0)}</strong>
              <small>{usaVentas ? 'Sincronizado con ventas' : 'Pesos · estimación CRM'}</small>
            </div>
            <div className="md-kpi">
              <div className="md-kpi-head"><span>Frecuencia de visitas</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{frecuenciaSemanal(metrica?.visitas ?? 0)}</strong>
              <small>{formatEntero(metrica?.visitas ?? 0)} visitas en el mes</small>
            </div>
            <div className="md-kpi">
              <div className="md-kpi-head"><span>Frecuencia de ventas</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{frecuenciaSemanal(metrica?.ventas ?? 0)}</strong>
              <small>{formatEntero(metrica?.ventas ?? 0)} ventas en el mes</small>
            </div>
            <div className="md-kpi">
              <div className="md-kpi-head"><span>Pacientes enviados</span><i style={{ background: '#0e9a9e' }} /></div>
              <strong>{formatEntero(metrica?.pacientes ?? 0)}</strong>
              <small>{usaVentas ? 'Pacientes únicos' : 'Total del mes'}</small>
            </div>
          </div>

          <div className="md-charts">
            <section className="md-chart-card">
              <h4>Evolución de ingresos</h4>
              <ColumnChart
                data={(metrica?.porSemana ?? []).map((p) => ({ label: p.label, value: p.ingresos }))}
                formatValue={(n) => formatMoney(n)}
                color="#0e9a9e"
                height={200}
              />
              <p className="md-chart-foot">Ingresos del período · Total del mes: {formatMoney(metrica?.ingresos ?? 0)}</p>
            </section>
            <section className="md-chart-card">
              <h4>Visitas y ventas por período</h4>
              <GroupedColumnChart
                labels={(metrica?.porSemana ?? []).map((p) => p.label)}
                series={[
                  { name: 'Visitas', color: '#0e9a9e', values: (metrica?.porSemana ?? []).map((p) => p.visitas) },
                  { name: 'Ventas', color: '#f59e0b', values: (metrica?.porSemana ?? []).map((p) => p.ventas) },
                ]}
                height={220}
              />
              <p className="md-chart-foot">Total del mes: {formatEntero(metrica?.visitas ?? 0)} visitas · {formatEntero(metrica?.ventas ?? 0)} ventas</p>
            </section>
          </div>

          <section className="md-history">
            <div className="md-history-head">
              <h3 className="md-section-title">Historial de visitas y registros</h3>
              <span>{etiquetaMesCorta(mes)} · {rows.length} {rows.length === 1 ? 'visita' : 'visitas'}</span>
            </div>
            <div className="md-table-wrap">
              <table className="md-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Visitador</th>
                    <th>Boletas</th>
                    <th>Ventas</th>
                    <th>Pacientes</th>
                    <th>Ingresos</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ visita, resumen }) => (
                    <tr key={visita.id}>
                      <td>{fechaHoraCorta(visita).split(' · ')[0]}</td>
                      <td>{nombreVisitadorPorId(snapshot, visita.id_visitador)}</td>
                      <td>{resumen?.boletas ?? 0}</td>
                      <td>{resumen?.ventas ?? 0}</td>
                      <td>{resumen?.pacientes ?? 0}</td>
                      <td className="md-money">{formatMoney(resumen?.ingresos ?? 0)}</td>
                      <td><button className="md-btn-see" onClick={() => setVisitOpen(visita.id)}>Ver</button></td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr><td colSpan={7} className="md-table-empty">Sin visitas registradas en este período.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="md-table-foot">Más recientes primero. Los totales de una visita forman parte del resumen mensual del médico.</p>
          </section>
        </>
      )}

      {editing && snapshot && medico && (
        <MedicoFormModal
          mode="edit"
          initial={medicoFormDesde(medico, persona, descripcionDeMedico(medico))}
          visitadores={snapshot.visitadores}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            showToast('Médico actualizado ✓', 'success')
            cargar(true)
          }}
        />
      )}

      {deleting && (
        <div className="md-overlay" onClick={() => !deletingBusy && setDeleting(false)}>
          <div className="md-confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3>Confirmar eliminación</h3>
            <p>¿Eliminar a <strong>{nombre}</strong>?</p>
            <p className="md-confirm-hint">La baja es lógica: el médico deja de aparecer en la cartera activa.</p>
            {deleteError && <div className="md-error">{deleteError}</div>}
            <div className="md-confirm-actions">
              <button className="md-btn" onClick={() => setDeleting(false)} disabled={deletingBusy}>Cancelar</button>
              <button className="md-btn md-btn--danger" onClick={handleDelete} disabled={deletingBusy}>
                {deletingBusy ? 'Eliminando…' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {visitOpen != null && snapshot && visitaAbierta && (
        <div className="md-overlay md-overlay--wide" onClick={() => setVisitOpen(null)}>
          <div className="md-visit-popup" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="md-visit-popup-head">
              <span>Detalle de la visita</span>
              <button className="md-close" onClick={() => setVisitOpen(null)} aria-label="Cerrar">×</button>
            </div>
            <div className="md-visit-popup-body">
              <VisitaDetalleContenido snapshot={snapshot} visita={visitaAbierta} />
            </div>
          </div>
        </div>
      )}

      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </AdminLayout>
  )
}
