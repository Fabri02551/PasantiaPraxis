import { useEffect, useMemo, useRef, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout/AdminLayout'
import type { AdminView } from '../../components/AdminSidebar/AdminSidebar'
import {
  CHART_COLORS,
  ColumnChart,
  ComboChart,
  DonutChart,
  GroupedColumnChart,
  HorizontalBars,
  LineChart,
} from '../../components/Charts/Charts'
import {
  calcularMetricas,
  etiquetaMesCorta,
  fechaDeVisita,
  formatEntero,
  formatMoney,
  getAnalyticsSnapshot,
  mesActual,
  metasPorVisitador,
  metricasDeMedico,
  nombreMedico,
  nombreVisitador,
  opcionesMeses,
  rankingMedicosPorVisitador,
  resumenMedicos,
  topExamenes,
  topLaboratorioPorMedico,
  topMedicoPorVisitador,
  ultimoMesConVisitas,
  visitasPorEspecialidad,
  visitasPorMesDelAnio,
  visitasPorSemana,
  type AnalyticsSnapshot,
  type ResumenMedico,
} from '../../../core/utils/analytics'
import './Graficos.css'

interface Props {
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
}

const MESES_6 = opcionesMeses(6)
const MESES_12 = opcionesMeses(12)
const CLAVES_6 = new Set(MESES_6.map((m) => m.key))

const corto = (texto: string, max = 26) => {
  const t = (texto || '').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

const detalleMedico = (r: ResumenMedico) =>
  `${formatEntero(r.metrica.visitas)} visitas · ${formatEntero(r.metrica.papeletas)} ítems vendidos · ${formatEntero(r.metrica.ventas)} ventas`

export const GraficosView: React.FC<Props> = ({ currentView, onNavigate, onLogout }) => {
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [mesPerf, setMesPerf] = useState(mesActual())
  const [medicoPerf, setMedicoPerf] = useState('all')
  const [visitadorPerf, setVisitadorPerf] = useState('all')
  const [visitadorTop, setVisitadorTop] = useState('all')
  const autoMes = useRef(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    getAnalyticsSnapshot()
      .then((data) => { if (!cancelled) setSnapshot(data) })
      .catch(() => { if (!cancelled) setSnapshot(null) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  // Si el mes en curso todavía no tiene visitas, mostramos el último mes con
  // actividad: así los paneles no arrancan vacíos tras un período sin campo.
  useEffect(() => {
    if (!snapshot || autoMes.current) return
    autoMes.current = true
    setMesPerf(ultimoMesConVisitas(snapshot))
  }, [snapshot])

  const anios = useMemo(() => {
    const set = new Set<number>([new Date().getFullYear()])
    snapshot?.visitas.forEach((v) => {
      const d = fechaDeVisita(v)
      if (d) set.add(d.getFullYear())
    })
    return [...set].sort((a, b) => b - a)
  }, [snapshot])

  const visitasAnio = useMemo(
    () => (snapshot ? visitasPorMesDelAnio(snapshot.visitas, anio) : []),
    [snapshot, anio],
  )

  const especialidades = useMemo(
    () => (snapshot ? visitasPorEspecialidad(snapshot) : []),
    [snapshot],
  )

  const papeletasIngresos = useMemo(() => {
    if (!snapshot) return { labels: [] as string[], papeletas: [] as number[], ingresos: [] as number[] }
    const metricas = MESES_6.map((m) => calcularMetricas(snapshot, snapshot.visitas, m.key))
    return {
      labels: MESES_6.map((m) => etiquetaMesCorta(m.key)),
      papeletas: metricas.map((m) => m.papeletas),
      ingresos: metricas.map((m) => m.ingresos),
    }
  }, [snapshot])

  const productividadSemanal = useMemo(
    () => (snapshot ? visitasPorSemana(snapshot.visitas, 8) : []),
    [snapshot],
  )

  const metas = useMemo(
    () => (snapshot ? metasPorVisitador(snapshot, mesPerf, 20) : []),
    [snapshot, mesPerf],
  )

  const filasMedicos = useMemo(
    () => (snapshot ? resumenMedicos(snapshot, mesPerf) : []),
    [snapshot, mesPerf],
  )

  const opcionesMedicos = useMemo(() => {
    if (!snapshot) return []
    const conVisitas = new Set(snapshot.visitas.map((v) => v.id_medico).filter((x): x is number => x != null))
    return [...snapshot.medicos.values()]
      .filter((m) => m.status !== false && conVisitas.has(m.persona_id))
      .map((m) => ({
        id: m.persona_id,
        nombre: nombreMedico(snapshot.personas.get(m.persona_id), `Médico #${m.persona_id}`),
      }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
  }, [snapshot])

  const filasPerf = useMemo(
    () =>
      filasMedicos.filter((r) => {
        if (visitadorPerf !== 'all' && String(r.visitadorId ?? '') !== visitadorPerf) return false
        if (medicoPerf !== 'all' && String(r.id) !== medicoPerf) return false
        return true
      }),
    [filasMedicos, visitadorPerf, medicoPerf],
  )

  const topIngreso = useMemo(
    () =>
      [...filasPerf]
        .filter((r) => r.metrica.ingresos > 0)
        .sort((a, b) => b.metrica.ingresos - a.metrica.ingresos)[0] ?? null,
    [filasPerf],
  )

  const topVisitas = useMemo(
    () =>
      [...filasPerf]
        .filter((r) => r.metrica.visitas > 0)
        .sort((a, b) => b.metrica.visitas - a.metrica.visitas)[0] ?? null,
    [filasPerf],
  )

  const filasIngresos = useMemo(
    () =>
      [...filasPerf]
        .filter((r) => r.metrica.ingresos > 0)
        .sort((a, b) => b.metrica.ingresos - a.metrica.ingresos)
        .slice(0, 6),
    [filasPerf],
  )

  const filasActividad = useMemo(
    () =>
      [...filasPerf]
        .filter((r) => r.metrica.visitas > 0)
        .sort((a, b) => b.metrica.visitas - a.metrica.visitas || b.metrica.ventas - a.metrica.ventas)
        .slice(0, 6),
    [filasPerf],
  )

  const filasBoletas = useMemo(
    () =>
      [...filasPerf]
        .filter((r) => r.metrica.papeletas > 0)
        .sort((a, b) => b.metrica.papeletas - a.metrica.papeletas || b.metrica.pacientes - a.metrica.pacientes)
        .slice(0, 6),
    [filasPerf],
  )

  const medicoSeleccionado = useMemo(() => {
    const id = medicoPerf !== 'all' ? Number(medicoPerf) : topIngreso?.id ?? topVisitas?.id ?? null
    return filasMedicos.find((r) => r.id === id) ?? null
  }, [medicoPerf, topIngreso, topVisitas, filasMedicos])

  const metricaSeleccionada = useMemo(
    () => (snapshot && medicoSeleccionado ? metricasDeMedico(snapshot, medicoSeleccionado.id, mesPerf) : null),
    [snapshot, medicoSeleccionado, mesPerf],
  )

  const examenes = useMemo(
    () => (snapshot ? topExamenes(snapshot, null, 8, CLAVES_6) : []),
    [snapshot],
  )

  const medicoPorVisitador = useMemo(
    () => (snapshot ? topMedicoPorVisitador(snapshot, mesPerf, 8) : []),
    [snapshot, mesPerf],
  )

  const laboratorioPorMedico = useMemo(
    () => (snapshot ? topLaboratorioPorMedico(snapshot, mesPerf, 6) : []),
    [snapshot, mesPerf],
  )

  const rankingPorVisitador = useMemo(
    () => (snapshot
      ? rankingMedicosPorVisitador(
          snapshot,
          mesPerf,
          visitadorTop !== 'all' ? Number(visitadorTop) : null,
        )
      : []),
    [snapshot, mesPerf, visitadorTop],
  )

  const visitadores = snapshot?.visitadores ?? []
  const pacientesBoletas = filasBoletas.reduce((acc, r) => acc + r.metrica.pacientes, 0)
  const mesLabel = etiquetaMesCorta(mesPerf)
  const sinDatos = !loading && !snapshot
  const ventasNoDisponibles = !loading && (!snapshot || snapshot.ventasEstado === 'error')
  const estadoVentas = loading ? 'Cargando…' : ventasNoDisponibles ? 'Ventas no disponibles' : null
  const mensajeVentas = estadoVentas && <p className="chart-empty">{estadoVentas}</p>

  const selectMes = (
    <label className="graf-month">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
      <select value={mesPerf} onChange={(e) => setMesPerf(e.target.value)} aria-label="Mes">
        {MESES_12.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
      </select>
    </label>
  )

  return (
    <AdminLayout currentView={currentView} onNavigate={onNavigate} onLogout={onLogout} title="Gráficos y Estadísticas">
      <div className="graf-head">
        <div>
          <h2 className="graf-title">Analítica Avanzada de Visitas</h2>
          <p className="graf-sub">Visualiza el rendimiento de la operación técnica, volumen mensual e indicadores de cumplimiento.</p>
        </div>
        <span className="graf-live" role="status"><i /> {estadoVentas ?? 'Datos CRM y ventas actualizados'}</span>
      </div>

      {sinDatos && (
        <div className="graf-card graf-error">
          No se pudo cargar la información analítica. Revisa la conexión con el servidor e intenta de nuevo.
        </div>
      )}

      <section className="graf-card">
        <div className="graf-card-head">
          <div>
            <h3 className="graf-card-title">Visitas por Mes (Histórico Anual)</h3>
            <p className="graf-card-sub">Visitas realizadas registradas en el CRM durante {anio}.</p>
          </div>
          <select className="graf-year" value={anio} onChange={(e) => setAnio(Number(e.target.value))} aria-label="Año">
            {anios.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        {loading ? (
          <p className="chart-empty">Cargando…</p>
        ) : (
          <ColumnChart data={visitasAnio.map((x) => ({ label: x.label, value: x.valor }))} color="#0e9a9e" height={220} />
        )}
      </section>

      <div className="graf-grid">
        <section className="graf-card">
          <div className="graf-card-head">
            <div>
              <h3 className="graf-card-title">Distribución por Especialidad</h3>
              <p className="graf-card-sub">Visitas realizadas por especialidad del médico.</p>
            </div>
          </div>
          {loading ? (
            <p className="chart-empty">Cargando…</p>
          ) : (
            <DonutChart
              data={especialidades.map((e) => ({ label: e.label, value: e.valor, color: e.color }))}
              centerLabel="visitas"
              centerValue={formatEntero(especialidades.reduce((acc, e) => acc + e.valor, 0))}
              size={158}
              thickness={24}
            />
          )}
        </section>

        <section className="graf-card">
          <div className="graf-card-head">
            <div>
              <h3 className="graf-card-title">Cantidad de Ítems Vendidos vs Ingresos</h3>
              <p className="graf-card-sub">Ítems facturados e ingresos registrados en el microservicio de ventas · últimos 6 meses.</p>
            </div>
          </div>
          {mensajeVentas || (
            <ComboChart
              labels={papeletasIngresos.labels}
              bars={{ name: 'Ítems vendidos', color: '#0e9a9e', values: papeletasIngresos.papeletas }}
              line={{ name: 'Ingresos', color: '#f59e0b', values: papeletasIngresos.ingresos }}
              barFormat={(n) => formatEntero(n)}
              lineFormat={(n) => formatMoney(n)}
              height={240}
            />
          )}
        </section>
      </div>

      <section className="graf-card">
        <div className="graf-card-head">
          <div>
            <h3 className="graf-card-title">Tendencia de Productividad (Histórico Semanal)</h3>
            <p className="graf-card-sub">Visitas realizadas en las últimas 8 semanas móviles.</p>
          </div>
        </div>
        {loading ? (
          <p className="chart-empty">Cargando…</p>
        ) : (
          <LineChart data={productividadSemanal.map((x) => ({ label: x.label, value: x.valor }))} color="#0e9a9e" height={220} />
        )}
      </section>

      <section className="graf-card">
        <div className="graf-card-head">
          <div>
            <h3 className="graf-card-title">Cumplimiento de Metas por Visitador</h3>
            <p className="graf-card-sub">Meta de referencia: 20 visitas realizadas al mes · {mesLabel}.</p>
          </div>
          {selectMes}
        </div>
        {loading ? (
          <p className="chart-empty">Cargando…</p>
        ) : (
          <HorizontalBars
            data={metas.map((m) => ({
              label: m.nombre,
              value: m.porcentaje,
              extra: `${formatEntero(m.visitas)} de 20 visitas`,
            }))}
            colores={metas.map((m) => m.color)}
            formatValue={(n) => `${Math.round(n)}%`}
            empty="Sin visitas registradas en el período"
          />
        )}
      </section>

      <section className="graf-section">
        <div className="graf-section-head">
          <div>
            <h2 className="graf-section-title">Rendimiento General de Médicos</h2>
            <p className="graf-section-sub">Desempeño comercial por médico y visitador · {mesLabel}.</p>
          </div>
          <div className="graf-filters">
            <select className="graf-select" value={medicoPerf} onChange={(e) => setMedicoPerf(e.target.value)} aria-label="Médico">
              <option value="all">Todos los médicos</option>
              {opcionesMedicos.map((m) => <option key={m.id} value={String(m.id)}>{m.nombre}</option>)}
            </select>
            <select className="graf-select" value={visitadorPerf} onChange={(e) => setVisitadorPerf(e.target.value)} aria-label="Visitador">
              <option value="all">Todos los visitadores</option>
              {visitadores.map((v) => (
                <option key={v.persona_id} value={String(v.persona_id)}>{nombreVisitador(v)}</option>
              ))}
            </select>
            {selectMes}
          </div>
        </div>

        <div className="graf-topcards">
          <div className="graf-topcard">
            <div className="graf-topcard-head">
              <span>Médico con más ingresos</span>
              <strong className="graf-topcard-figure">{!estadoVentas && topIngreso ? formatMoney(topIngreso.metrica.ingresos) : '—'}</strong>
            </div>
            <h3>{estadoVentas ?? topIngreso?.nombre ?? 'Sin datos en el período'}</h3>
            {!estadoVentas && <p>{topIngreso ? `${topIngreso.especialidad} · ${topIngreso.institucion}` : 'Ajusta los filtros o el mes.'}</p>}
            {!estadoVentas && topIngreso && <span className="graf-topcard-meta">{detalleMedico(topIngreso)} · {formatEntero(topIngreso.metrica.pacientes)} pacientes</span>}
          </div>
          <div className="graf-topcard">
            <div className="graf-topcard-head">
              <span>Médico más visitado</span>
              <strong className="graf-topcard-figure graf-topcard-figure--teal">{topVisitas ? `${formatEntero(topVisitas.metrica.visitas)} visitas` : '—'}</strong>
            </div>
            <h3>{topVisitas?.nombre ?? 'Sin datos en el período'}</h3>
            <p>{topVisitas ? `${topVisitas.especialidad} · ${topVisitas.institucion}` : 'Ajusta los filtros o el mes.'}</p>
            {!estadoVentas && topVisitas && (
              <span className="graf-topcard-meta">
                {formatMoney(topVisitas.metrica.ingresos)} · {formatEntero(topVisitas.metrica.papeletas)} ítems vendidos · {formatEntero(topVisitas.metrica.ventas)} ventas · {formatEntero(topVisitas.metrica.pacientes)} pacientes
              </span>
            )}
          </div>
        </div>

        <div className="graf-grid">
          <section className="graf-card">
            <h3 className="graf-card-title">Ingresos por Médico</h3>
            <p className="graf-card-sub">Médicos con mayor ingreso · {mesLabel}.</p>
            {mensajeVentas || (
              <ColumnChart
                data={filasIngresos.map((r) => ({ label: corto(r.nombre, 12), value: r.metrica.ingresos }))}
                colors={CHART_COLORS}
                formatValue={(n) => formatMoney(n)}
                height={230}
              />
            )}
          </section>

          <section className="graf-card">
            <h3 className="graf-card-title">{ventasNoDisponibles ? 'Visitas por Médico' : 'Visitas y Ventas por Médico'}</h3>
            <p className="graf-card-sub">{ventasNoDisponibles ? 'Visitas registradas en el CRM' : 'Actividad comercial de los médicos más visitados'} · {mesLabel}.</p>
            {loading ? (
              <p className="chart-empty">Cargando…</p>
            ) : (
              <GroupedColumnChart
                labels={filasActividad.map((r) => corto(r.nombre, 12))}
                series={[
                  { name: 'Visitas', color: '#0e9a9e', values: filasActividad.map((r) => r.metrica.visitas) },
                  ...(ventasNoDisponibles ? [] : [{ name: 'Ventas', color: '#f59e0b', values: filasActividad.map((r) => r.metrica.ventas) }]),
                ]}
                height={230}
              />
            )}
          </section>

          <section className="graf-card">
            <h3 className="graf-card-title">Ingresos de {medicoSeleccionado ? corto(medicoSeleccionado.nombre, 24) : 'un médico'} · {mesLabel}</h3>
            <p className="graf-card-sub">Evolución semanal del ingreso registrado.</p>
            {mensajeVentas || (
              <ColumnChart
                data={(metricaSeleccionada?.porSemana ?? []).map((p) => ({ label: p.label, value: p.ingresos }))}
                color="#0e9a9e"
                formatValue={(n) => formatMoney(n)}
                height={220}
              />
            )}
          </section>

          <section className="graf-card">
            <h3 className="graf-card-title">Cantidad de Ítems Vendidos por Médico</h3>
            <p className="graf-card-sub">Ítems vendidos por los médicos con mayor volumen · {mesLabel}.</p>
            {mensajeVentas || (
              <ColumnChart
                data={filasBoletas.map((r) => ({ label: corto(r.nombre, 12), value: r.metrica.papeletas }))}
                colors={CHART_COLORS}
                height={220}
              />
            )}
            {!estadoVentas && <p className="graf-note">Pacientes enviados: {formatEntero(pacientesBoletas)} · Ventas: {formatEntero(filasBoletas.reduce((acc, r) => acc + r.metrica.ventas, 0))}</p>}
          </section>
        </div>
      </section>

      <section className="graf-section">
        <div className="graf-section-head">
          <div>
            <h2 className="graf-section-title">Inteligencia comercial</h2>
            <p className="graf-section-sub">Exámenes, laboratorios y cobertura de la cartera por visitador.</p>
          </div>
        </div>

        <div className="graf-grid">
          <section className="graf-card">
            <h3 className="graf-card-title">Top Exámenes de Laboratorio</h3>
            <p className="graf-card-sub">Estudios más solicitados · últimos 6 meses.</p>
            {mensajeVentas || <HorizontalBars
              data={examenes.map((e) => ({
                label: e.nombre,
                value: e.unidades,
                extra: `${e.area} · ${formatMoney(e.ingresos)}`,
              }))}
              colores={CHART_COLORS}
              formatValue={(n) => formatEntero(n)}
              empty="Sin estudios registrados"
            />}
          </section>

          <section className="graf-card">
            <h3 className="graf-card-title">Top Laboratorio por Médico</h3>
            <p className="graf-card-sub">Examen más solicitado por cada médico · {mesLabel}.</p>
            {mensajeVentas || <HorizontalBars
              data={laboratorioPorMedico.map((r) => ({
                label: r.medico,
                value: r.unidades,
                extra: r.unidades > 0 ? `${r.laboratorio} · ${r.area}` : r.laboratorio,
              }))}
              colores={CHART_COLORS}
              formatValue={(n) => formatEntero(n)}
              empty="Sin estudios registrados en el período"
            />}
          </section>

          <section className="graf-card">
            <h3 className="graf-card-title">Top Médico por Visitador</h3>
            <p className="graf-card-sub">Médico con más ventas por cada visitador · {mesLabel}.</p>
            {mensajeVentas || <HorizontalBars
              data={medicoPorVisitador.map((r) => ({
                label: r.visitador,
                value: r.ventas,
                extra: `${r.medico} · ${formatMoney(r.ingresos)}`,
              }))}
              colores={CHART_COLORS}
              formatValue={(n) => `${formatEntero(n)} ventas`}
              empty="Sin ventas registradas en el período"
            />}
          </section>

          <section className="graf-card">
            <div className="graf-card-head">
              <div>
                <h3 className="graf-card-title">Top Médico del Visitador</h3>
                <p className="graf-card-sub">Ranking de médicos por ventas del visitador seleccionado · {mesLabel}.</p>
              </div>
            </div>
            <select className="graf-select graf-select--full" value={visitadorTop} onChange={(e) => setVisitadorTop(e.target.value)} aria-label="Visitador del ranking" disabled={!!estadoVentas}>
              <option value="all">Todos los visitadores</option>
              {visitadores.map((v) => (
                <option key={v.persona_id} value={String(v.persona_id)}>{nombreVisitador(v)}</option>
              ))}
            </select>
            {mensajeVentas || <HorizontalBars
              data={rankingPorVisitador.map((r) => ({
                label: r.nombre,
                value: r.valor,
                extra: r.extra,
              }))}
              colores={CHART_COLORS}
              formatValue={(n) => `${formatEntero(n)} ventas`}
              empty="Sin ventas registradas en el período"
            />}
          </section>
        </div>
      </section>
    </AdminLayout>
  )
}

export default GraficosView
