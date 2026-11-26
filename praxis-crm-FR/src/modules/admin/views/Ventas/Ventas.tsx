import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AdminLayout } from '../../components/AdminLayout/AdminLayout'
import type { AdminView } from '../../components/AdminSidebar/AdminSidebar'
import { ApiError } from '../../../core/lib/api'
import { Paginador } from '../../../core/components/Paginador/Paginador'
import { Toast, type ToastType } from '../../../core/components/Toast/Toast'
import { medicoService, type MedicoBE } from '../../../core/services/medico.service'
import {
  ventaService,
  type ERPAutoMappingPreviewBE,
  type ERPPendingDoctorBE,
  type ERPStagedOrderBE,
  type ERPSyncStatusBE,
  type SalesHealthBE,
  type SyncStatusBE,
  type VentaBE,
} from '../../../core/services/venta.service'
import { formatEntero, formatMoney } from '../../../core/utils/analytics'
import { downloadExcelWorkbook, type ExcelSheet } from '../../../core/utils/exportExcel'
import './Ventas.css'

interface Props {
  currentView: AdminView
  onNavigate: (v: AdminView) => void
  onLogout: () => void
}

type TabId = 'ordenes' | 'staging' | 'pendientes'

const PAGE_SIZE = 15
const ERP_PAGE_SIZE = 20

const hoyIso = (): string => {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const inicioMesIso = (): string => {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}-01`
}

const haceDiasIso = (dias: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - dias)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const formatFechaHora = (raw?: string | null): string => {
  if (!raw) return 'Sin registro'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleString('es-BO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const formatFechaCorta = (raw?: string | null): string => {
  if (!raw) return '—'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleDateString('es-BO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

const formatFechaIso = (raw?: string | null): string => {
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return String(raw)
  return d.toISOString().slice(0, 10)
}

const nombreMedicoCRM = (m: MedicoBE): string =>
  [m.nombre, m.primer_apellido, m.segundo_apellido].filter(Boolean).join(' ').trim() || `Médico #${m.persona_id}`

export const VentasView: React.FC<Props> = ({ currentView, onNavigate, onLogout }) => {
  const [health, setHealth] = useState<SalesHealthBE | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatusBE | null>(null)
  const [erpStatus, setErpStatus] = useState<ERPSyncStatusBE | null>(null)
  const [ordenes, setOrdenes] = useState<VentaBE[]>([])
  const [erpOrdenes, setErpOrdenes] = useState<ERPStagedOrderBE[]>([])
  const [erpTotal, setErpTotal] = useState(0)
  const [erpPage, setErpPage] = useState(1)
  const [pendientes, setPendientes] = useState<ERPPendingDoctorBE[]>([])
  const [autoPreview, setAutoPreview] = useState<ERPAutoMappingPreviewBE | null>(null)
  const [medicosCRM, setMedicosCRM] = useState<MedicoBE[]>([])
  const [mapeoSeleccion, setMapeoSeleccion] = useState<Record<number, string>>({})

  const [tab, setTab] = useState<TabId>('ordenes')
  const [loading, setLoading] = useState(true)
  const [syncingCrm, setSyncingCrm] = useState(false)
  const [syncingErp, setSyncingErp] = useState(false)
  const [autoMapping, setAutoMapping] = useState(false)
  const [mappingDoctorId, setMappingDoctorId] = useState<number | null>(null)

  const [search, setSearch] = useState('')
  const [filtroDesde, setFiltroDesde] = useState('')
  const [filtroHasta, setFiltroHasta] = useState('')
  const [page, setPage] = useState(1)

  const [detailOrder, setDetailOrder] = useState<VentaBE | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [exportOpen, setExportOpen] = useState(false)
  const [exportDesde, setExportDesde] = useState(inicioMesIso)
  const [exportHasta, setExportHasta] = useState(hoyIso)
  const [exportConItems, setExportConItems] = useState(true)
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)

  const [toast, setToast] = useState<{ msg: string; type: ToastType } | null>(null)
  const pollTimerRef = useRef<number | null>(null)

  const notify = useCallback((msg: string, type: ToastType = 'info') => {
    setToast({ msg, type })
  }, [])

  const cargarTodo = useCallback(async (targetErpPage = 1) => {
    setLoading(true)
    const offset = Math.max(0, (targetErpPage - 1) * ERP_PAGE_SIZE)
    const [rHealth, rSync, rErp, rOrdenes, rErpOrdenes, rPendientes] = await Promise.allSettled([
      ventaService.health(),
      ventaService.syncStatus(),
      ventaService.erpStatus(),
      ventaService.ordenes(),
      ventaService.erpOrdenes({ limit: ERP_PAGE_SIZE, offset }),
      ventaService.erpMedicosPendientes(),
    ])

    const syncOk = rSync.status === 'fulfilled'
    const erpOk = rErp.status === 'fulfilled'
    setSyncStatus(syncOk ? rSync.value : null)
    setErpStatus(erpOk ? rErp.value : null)

    let ordenesResueltas: VentaBE[] = []
    let analiticaDisponible: boolean | null = null
    let analiticaError: string | undefined

    if (rOrdenes.status === 'fulfilled' && Array.isArray(rOrdenes.value)) {
      ordenesResueltas = rOrdenes.value
    } else if (rOrdenes.status === 'rejected' && rOrdenes.reason instanceof ApiError && rOrdenes.reason.status === 404) {
      // Compatibilidad con contenedor API ya levantado sin rebuild.
      try {
        const analitica = await ventaService.analitica()
        analiticaDisponible = analitica.disponible
        analiticaError = analitica.error
        ordenesResueltas = Array.isArray(analitica.ordenes) ? analitica.ordenes : []
      } catch (err) {
        analiticaDisponible = false
        analiticaError = err instanceof Error ? err.message : 'No disponible'
      }
    }
    setOrdenes(ordenesResueltas)

    if (rHealth.status === 'fulfilled') {
      setHealth(rHealth.value)
    } else if (
      rHealth.reason instanceof ApiError &&
      rHealth.reason.status === 404 &&
      (syncOk || erpOk || analiticaDisponible != null)
    ) {
      const ok = syncOk || erpOk || analiticaDisponible === true
      setHealth({
        disponible: ok,
        status: ok ? 'ok' : 'down',
        service: 'praxis-sales-be',
        error: ok ? undefined : analiticaError,
      })
    } else {
      setHealth({
        disponible: false,
        status: 'error',
        error: rHealth.reason instanceof Error ? rHealth.reason.message : 'No disponible',
      })
    }

    if (rErpOrdenes.status === 'fulfilled') {
      setErpOrdenes(rErpOrdenes.value.ordenes ?? [])
      setErpTotal(rErpOrdenes.value.total ?? 0)
    } else {
      setErpOrdenes([])
      setErpTotal(0)
    }

    setPendientes(rPendientes.status === 'fulfilled' && Array.isArray(rPendientes.value) ? rPendientes.value : [])
    setLoading(false)
  }, [])

  useEffect(() => {
    void cargarTodo(1)
    return () => {
      if (pollTimerRef.current != null) window.clearInterval(pollTimerRef.current)
    }
  }, [cargarTodo])

  useEffect(() => {
    if (tab !== 'pendientes' || medicosCRM.length > 0) return
    medicoService
      .list()
      .then((list) => setMedicosCRM(Array.isArray(list) ? list : []))
      .catch(() => setMedicosCRM([]))
  }, [tab, medicosCRM.length])

  const cargarErpPagina = useCallback(async (nextPage: number) => {
    setErpPage(nextPage)
    try {
      const res = await ventaService.erpOrdenes({
        limit: ERP_PAGE_SIZE,
        offset: Math.max(0, (nextPage - 1) * ERP_PAGE_SIZE),
      })
      setErpOrdenes(res.ordenes ?? [])
      setErpTotal(res.total ?? 0)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error cargando staging ERP', 'error')
    }
  }, [notify])

  const handleSyncCrm = async () => {
    setSyncingCrm(true)
    try {
      const res = await ventaService.sincronizarTodo()
      notify(
        `${res.message || 'Sincronización CRM completada'}: ${res.synced.medicos_agregados} agregados, ${res.synced.medicos_modificados} modificados`,
        'success',
      )
      await cargarTodo(erpPage)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo sincronizar con CRM', 'error')
    } finally {
      setSyncingCrm(false)
    }
  }

  const handleSyncErpHoy = async () => {
    setSyncingErp(true)
    try {
      const res = await ventaService.erpSincronizarOrdenes()
      notify(res.message || 'Sincronización ERP iniciada', 'info')
      if (pollTimerRef.current != null) window.clearInterval(pollTimerRef.current)
      let attempts = 0
      pollTimerRef.current = window.setInterval(async () => {
        attempts += 1
        try {
          const st = await ventaService.erpStatus()
          setErpStatus(st)
          if (!st.is_running || attempts >= 10) {
            if (pollTimerRef.current != null) {
              window.clearInterval(pollTimerRef.current)
              pollTimerRef.current = null
            }
            await cargarTodo(erpPage)
            setSyncingErp(false)
            if (!st.is_running && !st.last_error) {
              notify('Sincronización ERP finalizada', 'success')
            } else if (st.last_error) {
              notify(`ERP reportó error: ${st.last_error}`, 'error')
            }
          }
        } catch {
          if (attempts >= 10 && pollTimerRef.current != null) {
            window.clearInterval(pollTimerRef.current)
            pollTimerRef.current = null
            setSyncingErp(false)
          }
        }
      }, 1500)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo iniciar sincronización ERP', 'error')
      setSyncingErp(false)
    }
  }

  const handleOpenDetail = async (orden: VentaBE) => {
    setDetailOrder(orden)
    if (Array.isArray(orden.items) && orden.items.length > 0) return
    setDetailLoading(true)
    try {
      const full = await ventaService.ordenDetalle(orden.idorden)
      setDetailOrder({ ...orden, ...full, items: full.items ?? [] })
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) {
        notify(err instanceof Error ? err.message : 'No se pudo cargar detalle de ítems', 'error')
      }
    } finally {
      setDetailLoading(false)
    }
  }

  const handlePreviewAutoMapeo = async () => {
    setAutoMapping(true)
    try {
      const preview = await ventaService.erpAutoMapeoPreview()
      setAutoPreview(preview)
      notify(`Vista previa: ${preview.candidates.length} médicos candidatos (${preview.matching_orders} órdenes)`, 'info')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error consultando auto-mapeo', 'error')
    } finally {
      setAutoMapping(false)
    }
  }

  const handleApplyAutoMapeo = async () => {
    setAutoMapping(true)
    try {
      const res = await ventaService.erpAutoMapeoAplicar()
      notify(`Auto-mapeo aplicado: ${res.mapped} médicos vinculados (${res.matching_orders} órdenes)`, 'success')
      setAutoPreview(null)
      await cargarTodo(erpPage)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo aplicar auto-mapeo', 'error')
    } finally {
      setAutoMapping(false)
    }
  }

  const handleMapearDoctor = async (erpDoctorId: number) => {
    const rawCrmId = Number(mapeoSeleccion[erpDoctorId])
    if (!Number.isFinite(rawCrmId) || rawCrmId <= 0) {
      notify('Selecciona un médico del CRM para vincular', 'error')
      return
    }
    setMappingDoctorId(erpDoctorId)
    try {
      const res = await ventaService.erpMapearMedico(erpDoctorId, rawCrmId)
      notify(res.message || 'Médico vinculado', 'success')
      await cargarTodo(erpPage)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al vincular médico', 'error')
    } finally {
      setMappingDoctorId(null)
    }
  }

  const ordenesFiltradas = useMemo(() => {
    const q = search.trim().toLowerCase()
    return ordenes.filter((o) => {
      const fechaIso = formatFechaIso(o.fechaorden)
      if (filtroDesde && (!fechaIso || fechaIso < filtroDesde)) return false
      if (filtroHasta && (!fechaIso || fechaIso > filtroHasta)) return false
      if (!q) return true
      return [
        String(o.idorden),
        o.folio ?? '',
        o.nombremedico ?? '',
        o.nombrepaciente ?? '',
        o.nombreempresa ?? '',
        o.documentofactura ?? '',
        o.observaciones ?? '',
      ].some((v) => v.toLowerCase().includes(q))
    })
  }, [ordenes, search, filtroDesde, filtroHasta])

  const totalPages = Math.max(1, Math.ceil(ordenesFiltradas.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageOrdenes = ordenesFiltradas.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const erpTotalPages = Math.max(1, Math.ceil(erpTotal / ERP_PAGE_SIZE))

  const kpis = useMemo(() => {
    let ingresos = 0
    let descuentos = 0
    let recargos = 0
    const medicos = new Set<number>()
    const pacientes = new Set<number>()
    for (const o of ordenesFiltradas) {
      ingresos += Number(o.montototal) || 0
      descuentos += Number(o.montodescuento) || 0
      recargos += Number(o.montorecargo) || 0
      if (o.idmedico > 0) medicos.add(o.idmedico)
      if (o.idpaciente > 0) pacientes.add(o.idpaciente)
    }
    return {
      total: ordenesFiltradas.length,
      ingresos,
      descuentos,
      recargos,
      medicos: medicos.size,
      pacientes: pacientes.size,
    }
  }, [ordenesFiltradas])

  const conteoRangoExport = useMemo(() => {
    if (!exportDesde && !exportHasta) return ordenes.length
    return ordenes.filter((o) => {
      const iso = formatFechaIso(o.fechaorden)
      if (!iso) return false
      if (exportDesde && iso < exportDesde) return false
      if (exportHasta && iso > exportHasta) return false
      return true
    }).length
  }, [ordenes, exportDesde, exportHasta])

  const abrirModalExport = () => {
    setExportError('')
    setExportDesde(filtroDesde || erpStatus?.effective_from_date || inicioMesIso())
    setExportHasta(filtroHasta || erpStatus?.effective_to_date || hoyIso())
    setExportOpen(true)
  }

  const handleExportExcel = async (e: React.FormEvent) => {
    e.preventDefault()
    setExportError('')
    if (!exportDesde || !exportHasta) {
      setExportError('Selecciona fecha desde y fecha hasta.')
      return
    }
    if (exportDesde > exportHasta) {
      setExportError('La fecha inicial no puede ser posterior a la fecha final.')
      return
    }

    setExporting(true)
    try {
      let lista: VentaBE[] = []
      if (exportConItems) {
        const res = await ventaService.analitica({ desde: exportDesde, hasta: exportHasta })
        if (!res.disponible) {
          throw new Error(res.error || 'El microservicio de ventas no respondió para exportar el rango')
        }
        lista = res.ordenes ?? []
      } else {
        try {
          lista = await ventaService.ordenes({ desde: exportDesde, hasta: exportHasta })
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            const res = await ventaService.analitica({ desde: exportDesde, hasta: exportHasta })
            if (!res.disponible) {
              throw new Error(res.error || 'El microservicio de ventas no respondió para exportar el rango')
            }
            lista = res.ordenes ?? []
          } else {
            throw err
          }
        }
      }

      if (lista.length === 0) {
        setExportError('No hay órdenes registradas en el rango de fechas seleccionado.')
        setExporting(false)
        return
      }

      const totalIngresos = lista.reduce((acc, o) => acc + (Number(o.montototal) || 0), 0)
      const totalDescuentos = lista.reduce((acc, o) => acc + (Number(o.montodescuento) || 0), 0)
      const totalRecargos = lista.reduce((acc, o) => acc + (Number(o.montorecargo) || 0), 0)
      const medicosUnicos = new Set(lista.map((o) => o.idmedico).filter((id) => id > 0)).size
      const pacientesUnicos = new Set(lista.map((o) => o.idpaciente).filter((id) => id > 0)).size

      const sheets: ExcelSheet[] = [
        {
          name: 'Órdenes',
          headers: [
            'ID Orden',
            'Folio',
            'Fecha Orden',
            'Fecha Entrega',
            'ID Médico',
            'Médico',
            'ID Paciente',
            'Paciente',
            'ID Empresa',
            'Empresa',
            'Sucursal',
            'Tipo Documento',
            'Nro. Documento',
            'Monto Total',
            'Descuento',
            'Recargo',
            'Cant. Ítems',
            'Observaciones',
          ],
          rows: lista.map((o) => [
            o.idorden,
            o.folio ?? '',
            formatFechaIso(o.fechaorden),
            formatFechaIso(o.fechaentrega),
            o.idmedico,
            o.nombremedico ?? '',
            o.idpaciente,
            o.nombrepaciente ?? '',
            o.idempresa,
            o.nombreempresa ?? '',
            o.idsucursal ?? '',
            o.tipodocumento ?? '',
            o.documentofactura ?? '',
            Number(o.montototal) || 0,
            Number(o.montodescuento) || 0,
            Number(o.montorecargo) || 0,
            Array.isArray(o.items) ? o.items.length : 0,
            o.observaciones ?? '',
          ]),
        },
      ]

      if (exportConItems) {
        const itemRows: (string | number)[][] = []
        for (const o of lista) {
          for (const it of o.items ?? []) {
            const monto = Number(it.montoitem) || 0
            const desc = Number(it.montodescuento) || 0
            itemRows.push([
              o.idorden,
              o.folio ?? '',
              formatFechaIso(o.fechaorden),
              o.nombremedico ?? '',
              o.nombrepaciente ?? '',
              it.iditem ?? '',
              it.descripcion,
              monto,
              desc,
              Math.max(0, monto - desc),
            ])
          }
        }
        sheets.push({
          name: 'Detalle de Ítems',
          headers: [
            'ID Orden',
            'Folio',
            'Fecha Orden',
            'Médico',
            'Paciente',
            'ID Ítem',
            'Descripción',
            'Monto Ítem',
            'Descuento',
            'Monto Neto',
          ],
          rows: itemRows,
        })
      }

      sheets.push({
        name: 'Resumen',
        headers: ['Indicador', 'Valor'],
        rows: [
          ['Fecha desde', exportDesde],
          ['Fecha hasta', exportHasta],
          ['Exportado el', new Date().toLocaleString('es-BO')],
          ['Total de órdenes', lista.length],
          ['Ingresos totales', Math.round(totalIngresos * 100) / 100],
          ['Descuentos totales', Math.round(totalDescuentos * 100) / 100],
          ['Recargos totales', Math.round(totalRecargos * 100) / 100],
          ['Médicos únicos', medicosUnicos],
          ['Pacientes únicos', pacientesUnicos],
        ],
      })

      downloadExcelWorkbook(`ventas_praxis_${exportDesde}_a_${exportHasta}.xlsx`, sheets)
      notify(`Excel generado con ${lista.length} órdenes`, 'success')
      setExportOpen(false)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Error generando archivo Excel')
    } finally {
      setExporting(false)
    }
  }

  return (
    <AdminLayout
      currentView={currentView}
      onNavigate={onNavigate}
      onLogout={onLogout}
      title="Ventas"
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Buscar folio, médico, paciente, empresa..."
    >
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

      <div className="vta-head">
        <div>
          <h2 className="vta-title">Ventas y Sincronización</h2>
          <p className="vta-sub">
            Datos del microservicio de ventas, sincronización con CRM/ERP y exportación a Excel.
          </p>
        </div>

        <div className="vta-actions">
          <button type="button" className="vta-btn vta-btn--ghost" onClick={() => cargarTodo(erpPage)} disabled={loading}>
            {loading ? 'Cargando...' : 'Actualizar'}
          </button>
          <button type="button" className="vta-btn vta-btn--navy" onClick={handleSyncCrm} disabled={syncingCrm}>
            {syncingCrm ? 'Sincronizando CRM...' : 'Sincronizar CRM'}
          </button>
          <button type="button" className="vta-btn vta-btn--teal" onClick={handleSyncErpHoy} disabled={syncingErp || erpStatus?.is_running}>
            {syncingErp || erpStatus?.is_running ? 'Sincronizando ERP...' : 'Sincronizar ERP hoy'}
          </button>
          <button type="button" className="vta-btn vta-btn--gold" onClick={abrirModalExport}>
            Exportar Excel
          </button>
        </div>
      </div>

      {/* Estado del microservicio + últimas sincronizaciones */}
      <section className="vta-status-grid">
        <article className="vta-status-card">
          <div className="vta-status-top">
            <span className="vta-status-kicker">Microservicio Ventas</span>
            <span className={`vta-badge ${health?.disponible ? 'vta-badge--ok' : 'vta-badge--err'}`}>
              <i />
              {health == null ? 'Verificando' : health.disponible ? 'En línea' : 'Sin conexión'}
            </span>
          </div>
          <div className="vta-status-main">
            <strong>{health?.service || 'praxis-sales-be'}</strong>
            <small>Estado reportado: {health?.status ?? '—'}</small>
          </div>
          {health?.error && <p className="vta-status-err">{health.error}</p>}
          <div className="vta-status-meta">
            <span>Órdenes espejadas: <b>{formatEntero(ordenes.length)}</b></span>
            <span>Pendientes mapeo: <b>{formatEntero(pendientes.length)}</b></span>
          </div>
        </article>

        <article className="vta-status-card">
          <div className="vta-status-top">
            <span className="vta-status-kicker">Última sincronización CRM</span>
            <span className={`vta-badge ${syncStatus?.is_running ? 'vta-badge--warn' : syncStatus?.last_error ? 'vta-badge--err' : 'vta-badge--ok'}`}>
              <i />
              {syncStatus?.is_running ? 'En curso' : syncStatus?.last_error ? 'Con error' : syncStatus ? 'Al día' : 'Sin datos'}
            </span>
          </div>
          <div className="vta-status-main">
            <strong>{formatFechaHora(syncStatus?.last_sync_at)}</strong>
            <small>
              Espejo: {formatEntero(syncStatus?.total_medicos ?? 0)} médicos · {formatEntero(syncStatus?.total_ciudades ?? 0)} ciudades · {formatEntero(syncStatus?.total_especialidades ?? 0)} especialidades
            </small>
          </div>
          {syncStatus?.last_error && <p className="vta-status-err">{syncStatus.last_error}</p>}
          <div className="vta-status-meta">
            <span>Agregados: <b>{formatEntero(syncStatus?.last_result?.medicos_agregados ?? 0)}</b></span>
            <span>Modificados: <b>{formatEntero(syncStatus?.last_result?.medicos_modificados ?? 0)}</b></span>
          </div>
        </article>

        <article className="vta-status-card">
          <div className="vta-status-top">
            <span className="vta-status-kicker">Última sincronización ERP</span>
            <span className={`vta-badge ${erpStatus?.is_running ? 'vta-badge--warn' : erpStatus?.last_error ? 'vta-badge--err' : erpStatus?.enabled ? 'vta-badge--ok' : 'vta-badge--muted'}`}>
              <i />
              {erpStatus?.is_running ? 'Importando' : erpStatus?.last_error ? 'Con error' : erpStatus?.enabled ? 'Habilitado' : 'Inactivo'}
            </span>
          </div>
          <div className="vta-status-main">
            <strong>{formatFechaHora(erpStatus?.last_success_at)}</strong>
            <small>
              Rango: {erpStatus?.effective_from_date || '—'} al {erpStatus?.effective_to_date || '—'} · Horario: {(erpStatus?.times ?? []).join(', ') || '—'} ({erpStatus?.timezone || 'UTC'})
            </small>
          </div>
          {(erpStatus?.last_error || erpStatus?.scope_error) && (
            <p className="vta-status-err">{erpStatus.last_error || erpStatus.scope_error}</p>
          )}
          <div className="vta-status-meta">
            <span>Importadas: <b>{formatEntero(erpStatus?.imported_erp_orders ?? 0)}</b></span>
            <span>Staging: <b>{formatEntero(erpStatus?.staged_orders ?? 0)}</b></span>
            <span>Sin mapear: <b>{formatEntero(erpStatus?.pending_mapping ?? 0)}</b></span>
          </div>
        </article>
      </section>

      {/* KPIs de órdenes */}
      <section className="vta-kpis">
        <div className="vta-kpi">
          <span>Órdenes en vista</span>
          <strong>{formatEntero(kpis.total)}</strong>
          <small>de {formatEntero(ordenes.length)} registradas</small>
        </div>
        <div className="vta-kpi">
          <span>Ingresos totales</span>
          <strong className="vta-kpi--money">{formatMoney(kpis.ingresos)}</strong>
          <small>Recargos: {formatMoney(kpis.recargos)}</small>
        </div>
        <div className="vta-kpi">
          <span>Descuentos aplicados</span>
          <strong>{formatMoney(kpis.descuentos)}</strong>
          <small>Sobre órdenes filtradas</small>
        </div>
        <div className="vta-kpi">
          <span>Cobertura</span>
          <strong>{formatEntero(kpis.medicos)} médicos</strong>
          <small>{formatEntero(kpis.pacientes)} pacientes únicos</small>
        </div>
      </section>

      {/* Tabs de datos del microservicio */}
      <div className="vta-tabs">
        <button type="button" className={`vta-tab ${tab === 'ordenes' ? 'active' : ''}`} onClick={() => setTab('ordenes')}>
          Órdenes de Venta ({formatEntero(ordenesFiltradas.length)})
        </button>
        <button type="button" className={`vta-tab ${tab === 'staging' ? 'active' : ''}`} onClick={() => setTab('staging')}>
          Staging ERP ({formatEntero(erpTotal)})
        </button>
        <button type="button" className={`vta-tab ${tab === 'pendientes' ? 'active' : ''}`} onClick={() => setTab('pendientes')}>
          Médicos ERP sin mapear ({formatEntero(pendientes.length)})
        </button>
      </div>

      {tab === 'ordenes' && (
        <>
          <div className="vta-toolbar">
            <div className="vta-search">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20L16 16" />
              </svg>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar por folio, médico, paciente, empresa, documento..."
              />
            </div>

            <label className="vta-date-field">
              <span>Desde</span>
              <input type="date" value={filtroDesde} onChange={(e) => setFiltroDesde(e.target.value)} />
            </label>
            <label className="vta-date-field">
              <span>Hasta</span>
              <input type="date" value={filtroHasta} onChange={(e) => setFiltroHasta(e.target.value)} />
            </label>

            {(search || filtroDesde || filtroHasta) && (
              <button
                type="button"
                className="vta-btn-clear"
                onClick={() => {
                  setSearch('')
                  setFiltroDesde('')
                  setFiltroHasta('')
                }}
              >
                Limpiar filtros
              </button>
            )}
          </div>

          <div className="vta-card">
            <div className="vta-table-wrap">
              <table className="vta-table">
                <thead>
                  <tr>
                    <th>Orden / Folio</th>
                    <th>Fecha Orden</th>
                    <th>Médico</th>
                    <th>Paciente</th>
                    <th>Empresa / Sucursal</th>
                    <th>Documento</th>
                    <th>Descuento</th>
                    <th>Total</th>
                    <th>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && ordenes.length === 0 ? (
                    <tr><td colSpan={9} className="vta-empty">Cargando órdenes del microservicio...</td></tr>
                  ) : pageOrdenes.length === 0 ? (
                    <tr><td colSpan={9} className="vta-empty">No hay órdenes que coincidan con el filtro.</td></tr>
                  ) : (
                    pageOrdenes.map((o) => (
                      <tr key={o.idorden}>
                        <td>
                          <strong className="vta-main-cell">#{o.idorden}</strong>
                          <small className="vta-sub-cell">Folio: {o.folio || '—'}</small>
                        </td>
                        <td>
                          <span className="vta-date">{formatFechaCorta(o.fechaorden)}</span>
                          {o.fechaentrega && <small className="vta-sub-cell">Entrega: {formatFechaCorta(o.fechaentrega)}</small>}
                        </td>
                        <td>
                          <strong className="vta-main-cell">{o.nombremedico || `Médico #${o.idmedico}`}</strong>
                          <small className="vta-sub-cell">ID {o.idmedico}</small>
                        </td>
                        <td>
                          <strong className="vta-main-cell">{o.nombrepaciente || `Paciente #${o.idpaciente}`}</strong>
                          <small className="vta-sub-cell">ID {o.idpaciente}</small>
                        </td>
                        <td>
                          <strong className="vta-main-cell">{o.nombreempresa || `Empresa #${o.idempresa}`}</strong>
                          <small className="vta-sub-cell">Sucursal: {o.idsucursal || '—'}</small>
                        </td>
                        <td>
                          <span className="vta-doc">{o.tipodocumento || 'DOC'}</span>
                          <small className="vta-sub-cell">{o.documentofactura || '—'}</small>
                        </td>
                        <td className="vta-num">{formatMoney(Number(o.montodescuento) || 0)}</td>
                        <td className="vta-money">{formatMoney(Number(o.montototal) || 0)}</td>
                        <td>
                          <button type="button" className="vta-btn-see" onClick={() => handleOpenDetail(o)}>
                            Ver ítems
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="vta-table-foot">
              <span>Mostrando {pageOrdenes.length} de {formatEntero(ordenesFiltradas.length)} órdenes</span>
              <Paginador page={currentPage} totalPages={totalPages} onPage={setPage} loading={loading} />
            </div>
          </div>
        </>
      )}

      {tab === 'staging' && (
        <div className="vta-card">
          <div className="vta-table-wrap">
            <table className="vta-table">
              <thead>
                <tr>
                  <th>ID ERP</th>
                  <th>Fecha Orden</th>
                  <th>Médico ERP</th>
                  <th>ID Médico ERP</th>
                  <th>ID Médico CRM</th>
                  <th>ID Orden Local</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {erpOrdenes.length === 0 ? (
                  <tr><td colSpan={7} className="vta-empty">Sin órdenes en staging ERP.</td></tr>
                ) : (
                  erpOrdenes.map((o) => {
                    const importada = o.crm_doctor_id != null && o.local_order_id != null
                    return (
                      <tr key={o.erp_order_id}>
                        <td><strong className="vta-main-cell">#{o.erp_order_id}</strong></td>
                        <td className="vta-date">{formatFechaCorta(o.fechaorden)}</td>
                        <td><strong className="vta-main-cell">{o.doctor_name}</strong></td>
                        <td>{o.erp_doctor_id}</td>
                        <td>{o.crm_doctor_id ?? '—'}</td>
                        <td>{o.local_order_id ? `#${o.local_order_id}` : '—'}</td>
                        <td>
                          <span className={`vta-badge ${importada ? 'vta-badge--ok' : 'vta-badge--warn'}`}>
                            <i />
                            {importada ? 'Importada' : 'Pendiente mapeo'}
                          </span>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="vta-table-foot">
            <span>Total staging ERP: {formatEntero(erpTotal)} órdenes</span>
            <Paginador page={erpPage} totalPages={erpTotalPages} onPage={cargarErpPagina} loading={loading} />
          </div>
        </div>
      )}

      {tab === 'pendientes' && (
        <div className="vta-pendientes-wrap">
          <div className="vta-pendientes-bar">
            <p>
              Médicos detectados en órdenes del ERP que aún no están vinculados con un médico del CRM.
            </p>
            <div className="vta-pendientes-btns">
              <button type="button" className="vta-btn vta-btn--ghost" onClick={handlePreviewAutoMapeo} disabled={autoMapping}>
                {autoMapping ? 'Consultando...' : 'Vista previa auto-mapeo'}
              </button>
              <button type="button" className="vta-btn vta-btn--teal" onClick={handleApplyAutoMapeo} disabled={autoMapping}>
                Aplicar auto-mapeo seguro
              </button>
            </div>
          </div>

          {autoPreview && (
            <div className="vta-preview-box">
              <strong>Resultado vista previa auto-mapeo</strong>
              <span>Candidatos exactos: <b>{autoPreview.candidates.length}</b></span>
              <span>Órdenes coincidentes: <b>{autoPreview.matching_orders}</b></span>
              <span>Faltantes en CRM: <b>{autoPreview.missing_in_crm}</b></span>
              <span>Nombres distintos: <b>{autoPreview.different_name.length}</b></span>
            </div>
          )}

          <div className="vta-card">
            <div className="vta-table-wrap">
              <table className="vta-table">
                <thead>
                  <tr>
                    <th>ID Médico ERP</th>
                    <th>Nombre en ERP</th>
                    <th>Órdenes en staging</th>
                    <th>Vincular con médico CRM</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {pendientes.length === 0 ? (
                    <tr><td colSpan={5} className="vta-empty">Todos los médicos ERP están mapeados.</td></tr>
                  ) : (
                    pendientes.map((p) => (
                      <tr key={p.erp_doctor_id}>
                        <td><strong className="vta-main-cell">{p.erp_doctor_id}</strong></td>
                        <td><strong className="vta-main-cell">{p.name}</strong></td>
                        <td>{formatEntero(p.orders)}</td>
                        <td>
                          <select
                            className="vta-map-select"
                            value={mapeoSeleccion[p.erp_doctor_id] ?? ''}
                            onChange={(e) =>
                              setMapeoSeleccion((prev) => ({ ...prev, [p.erp_doctor_id]: e.target.value }))
                            }
                          >
                            <option value="">Seleccionar médico CRM...</option>
                            {medicosCRM.map((m) => (
                              <option key={m.persona_id} value={String(m.persona_id)}>
                                {nombreMedicoCRM(m)} (ID {m.persona_id} · {m.matricula})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="vta-btn-see"
                            disabled={mappingDoctorId === p.erp_doctor_id || !mapeoSeleccion[p.erp_doctor_id]}
                            onClick={() => handleMapearDoctor(p.erp_doctor_id)}
                          >
                            {mappingDoctorId === p.erp_doctor_id ? 'Vinculando...' : 'Vincular'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal detalle de orden + ítems */}
      {detailOrder && (
        <div className="vta-modal-overlay" onClick={() => setDetailOrder(null)}>
          <div className="vta-modal vta-modal--wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label="Detalle de orden">
            <div className="vta-modal-head">
              <div>
                <h3>Orden #{detailOrder.idorden}</h3>
                <p>Folio {detailOrder.folio || '—'} · {formatFechaCorta(detailOrder.fechaorden)}</p>
              </div>
              <button type="button" className="vta-modal-close" onClick={() => setDetailOrder(null)} aria-label="Cerrar">×</button>
            </div>

            <div className="vta-modal-body">
              <div className="vta-detail-grid">
                <div><span>Médico</span><strong>{detailOrder.nombremedico || `ID ${detailOrder.idmedico}`}</strong></div>
                <div><span>Paciente</span><strong>{detailOrder.nombrepaciente || `ID ${detailOrder.idpaciente}`}</strong></div>
                <div><span>Empresa</span><strong>{detailOrder.nombreempresa || `ID ${detailOrder.idempresa}`}</strong></div>
                <div><span>Sucursal</span><strong>{detailOrder.idsucursal || '—'}</strong></div>
                <div><span>Documento</span><strong>{detailOrder.tipodocumento || '—'} {detailOrder.documentofactura || ''}</strong></div>
                <div><span>Fecha entrega</span><strong>{formatFechaHora(detailOrder.fechaentrega)}</strong></div>
                <div><span>Descuento</span><strong>{formatMoney(Number(detailOrder.montodescuento) || 0)}</strong></div>
                <div><span>Recargo</span><strong>{formatMoney(Number(detailOrder.montorecargo) || 0)}</strong></div>
                <div><span>Total</span><strong className="vta-kpi--money">{formatMoney(Number(detailOrder.montototal) || 0)}</strong></div>
              </div>

              {detailOrder.observaciones && (
                <div className="vta-obs">
                  <span>Observaciones:</span> {detailOrder.observaciones}
                </div>
              )}

              <h4 className="vta-items-title">Ítems de la orden</h4>
              {detailLoading ? (
                <p className="vta-items-loading">Cargando ítems...</p>
              ) : (detailOrder.items ?? []).length === 0 ? (
                <p className="vta-items-loading">Sin ítems asociados.</p>
              ) : (
                <div className="vta-items-wrap">
                  <table className="vta-items-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Descripción</th>
                        <th>Monto</th>
                        <th>Descuento</th>
                        <th>Neto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailOrder.items.map((it, idx) => {
                        const monto = Number(it.montoitem) || 0
                        const desc = Number(it.montodescuento) || 0
                        return (
                          <tr key={it.iditem ?? idx}>
                            <td>#{it.iditem ?? idx + 1}</td>
                            <td>{it.descripcion}</td>
                            <td>{formatMoney(monto)}</td>
                            <td>{formatMoney(desc)}</td>
                            <td><strong>{formatMoney(Math.max(0, monto - desc))}</strong></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de exportación a Excel con rango de fechas */}
      {exportOpen && (
        <div className="vta-modal-overlay" onClick={() => !exporting && setExportOpen(false)}>
          <div className="vta-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label="Exportar ventas a Excel">
            <div className="vta-modal-head">
              <div>
                <h3>Exportar ventas a Excel (.xlsx)</h3>
                <p>Selecciona el rango de fechas para generar el reporte descargable.</p>
              </div>
              <button
                type="button"
                className="vta-modal-close"
                onClick={() => setExportOpen(false)}
                disabled={exporting}
                aria-label="Cerrar"
              >
                ×
              </button>
            </div>

            <form className="vta-export-form" onSubmit={handleExportExcel}>
              <div className="vta-presets">
                <button
                  type="button"
                  onClick={() => {
                    const h = hoyIso()
                    setExportDesde(h)
                    setExportHasta(h)
                  }}
                >
                  Hoy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportDesde(haceDiasIso(6))
                    setExportHasta(hoyIso())
                  }}
                >
                  Últimos 7 días
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportDesde(inicioMesIso())
                    setExportHasta(hoyIso())
                  }}
                >
                  Mes actual
                </button>
              </div>

              <div className="vta-export-dates">
                <label>
                  <span>Desde *</span>
                  <input
                    type="date"
                    value={exportDesde}
                    onChange={(e) => setExportDesde(e.target.value)}
                    required
                  />
                </label>
                <label>
                  <span>Hasta *</span>
                  <input
                    type="date"
                    value={exportHasta}
                    onChange={(e) => setExportHasta(e.target.value)}
                    required
                  />
                </label>
              </div>

              <label className="vta-check">
                <input
                  type="checkbox"
                  checked={exportConItems}
                  onChange={(e) => setExportConItems(e.target.checked)}
                />
                <span>Incluir hoja adicional con el detalle de ítems por orden</span>
              </label>

              <div className="vta-export-preview">
                Órdenes detectadas en este rango: <strong>{formatEntero(conteoRangoExport)}</strong>
              </div>

              {exportError && <p className="vta-export-err">{exportError}</p>}

              <div className="vta-export-foot">
                <button
                  type="button"
                  className="vta-btn vta-btn--ghost"
                  onClick={() => setExportOpen(false)}
                  disabled={exporting}
                >
                  Cancelar
                </button>
                <button type="submit" className="vta-btn vta-btn--gold" disabled={exporting}>
                  {exporting ? 'Generando Excel...' : 'Descargar Excel (.xlsx)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

export default VentasView
