import { especialidadService, type Especialidad } from '../services/especialidad.service'
import { institucionService, type InstitucionBE } from '../services/institucion.service'
import { medicoService, type MedicoBE } from '../services/medico.service'
import { personaService, type Persona } from '../services/persona.service'
import {
  visitaService,
  type VisitaBE,
  type VisitaLaboratorioBE,
  type VisitaLaboratorioResumenBE,
} from '../services/visita.service'
import { ventaService, type VentaBE, type VentaItemBE, type VentasQuery } from '../services/venta.service'
import { visitadorService, type VisitadorBE } from '../services/visitador.service'
import { displayMedico } from './medicoPrefix'
import { hospitalFromDireccion, normalizeUbicaciones, type UbicacionMedico } from './medicoDireccion'

/**
 * Capa de datos y métricas del panel.
 *
 * Las visitas, las firmas y el GPS siguen viniendo del CRM. Las métricas
 * comerciales (boletas/papeletas, ventas, pacientes enviados e ingresos) se
 * leen del microservicio de ventas (`orden` + `orderitem` + `paciente`) a
 * través del proxy autenticado `GET /api/ventas/analitica`:
 *
 *   - papeletas/boletas  -> líneas de `orderitem` de las órdenes del período
 *   - ventas             -> cantidad de órdenes
 *   - pacientes enviados -> pacientes únicos de esas órdenes
 *   - ingresos           -> SUM(orden.montototal)
 *   - exámenes top       -> descripciones de `orderitem`
 *
 * Si el microservicio no está disponible o todavía no tiene órdenes, la capa
 * mantiene el respaldo histórico del CRM (`visita_laboratorio`) para que los
 * tableros no queden vacíos. `ventasFuente` indica cuál se está usando.
 */

export const esRealizada = (v: VisitaBE) => v.registrada === true || v.estado === 'realizada'

export type FuenteComercial = 'sales' | 'crm'
export type EstadoVentas = 'ok' | 'sin-datos' | 'error'

export type AnalyticsSnapshot = {
  visitas: VisitaBE[]
  labs: VisitaLaboratorioResumenBE[]
  /** Órdenes del microservicio de ventas dentro del rango consultado. */
  ventas: VentaBE[]
  ventasFuente: FuenteComercial
  ventasEstado: EstadoVentas
  personas: Map<number, Persona>
  medicos: Map<number, MedicoBE>
  visitadores: VisitadorBE[]
  especialidades: Map<number, Especialidad>
  instituciones: Map<number, InstitucionBE>
}

// Índices derivados por snapshot (construidos una sola vez por instancia en
// O(V + L + O) y guardados en WeakMap para mantener la firma pública intacta).
// Evita bucles O(N²) en VisitasAdmin, MedicosAdmin y Gráficos cuando hay miles
// de visitas proyectadas y cientos de médicos/órdenes.
type SnapshotIndex = {
  visitadoresById: Map<number, VisitadorBE>
  labsByVisita: Map<number, VisitaLaboratorioResumenBE[]>
  visitasByMedico: Map<number, VisitaBE[]>
  visitasByVisitador: Map<number, VisitaBE[]>
  primeraVisitaRealizadaPorMedicoDia: Map<string, number>
  ventasByMes: Map<string, VentaBE[]>
  ventasByMedicoMes: Map<string, VentaBE[]>
  ventasByVisitadorMes: Map<string, VentaBE[]>
  ventasByMedicoDia: Map<string, VentaBE[]>
}

const snapshotIndexCache = new WeakMap<AnalyticsSnapshot, SnapshotIndex>()

function getIndex(s: AnalyticsSnapshot): SnapshotIndex {
  const existing = snapshotIndexCache.get(s)
  if (existing) return existing

  const visitadoresById = new Map<number, VisitadorBE>()
  for (const v of s.visitadores) visitadoresById.set(v.persona_id, v)

  const labsByVisita = new Map<number, VisitaLaboratorioResumenBE[]>()
  for (const l of s.labs) {
    let arr = labsByVisita.get(l.visita_id)
    if (!arr) {
      arr = []
      labsByVisita.set(l.visita_id, arr)
    }
    arr.push(l)
  }

  const visitasByMedico = new Map<number, VisitaBE[]>()
  const visitasByVisitador = new Map<number, VisitaBE[]>()
  const primeraVisitaMeta = new Map<string, { id: number; time: number }>()

  for (const v of s.visitas) {
    let byVis = visitasByVisitador.get(v.id_visitador)
    if (!byVis) {
      byVis = []
      visitasByVisitador.set(v.id_visitador, byVis)
    }
    byVis.push(v)

    if (v.id_medico != null) {
      let byMed = visitasByMedico.get(v.id_medico)
      if (!byMed) {
        byMed = []
        visitasByMedico.set(v.id_medico, byMed)
      }
      byMed.push(v)

      if (esRealizada(v)) {
        const d = fechaDeVisitaReal(v)
        if (d) {
          const key = `${v.id_medico}|${diaKey(d)}`
          const t = d.getTime()
          const cur = primeraVisitaMeta.get(key)
          if (!cur || t < cur.time || (t === cur.time && v.id < cur.id)) {
            primeraVisitaMeta.set(key, { id: v.id, time: t })
          }
        }
      }
    }
  }

  const primeraVisitaRealizadaPorMedicoDia = new Map<string, number>()
  primeraVisitaMeta.forEach((meta, key) => {
    primeraVisitaRealizadaPorMedicoDia.set(key, meta.id)
  })

  const ventasByMes = new Map<string, VentaBE[]>()
  const ventasByMedicoMes = new Map<string, VentaBE[]>()
  const ventasByVisitadorMes = new Map<string, VentaBE[]>()
  const ventasByMedicoDia = new Map<string, VentaBE[]>()

  for (const venta of s.ventas) {
    const d = fechaDeVenta(venta)
    if (!d) continue
    const mk = mesKey(d)
    const dk = diaKey(d)

    let arrMes = ventasByMes.get(mk)
    if (!arrMes) {
      arrMes = []
      ventasByMes.set(mk, arrMes)
    }
    arrMes.push(venta)

    const medMesKey = `${venta.idmedico}|${mk}`
    let arrMedMes = ventasByMedicoMes.get(medMesKey)
    if (!arrMedMes) {
      arrMedMes = []
      ventasByMedicoMes.set(medMesKey, arrMedMes)
    }
    arrMedMes.push(venta)

    const medDiaKey = `${venta.idmedico}|${dk}`
    let arrMedDia = ventasByMedicoDia.get(medDiaKey)
    if (!arrMedDia) {
      arrMedDia = []
      ventasByMedicoDia.set(medDiaKey, arrMedDia)
    }
    arrMedDia.push(venta)

    const vid = visitadorDeVenta(s, venta)
    if (vid != null) {
      const visMesKey = `${vid}|${mk}`
      let arrVisMes = ventasByVisitadorMes.get(visMesKey)
      if (!arrVisMes) {
        arrVisMes = []
        ventasByVisitadorMes.set(visMesKey, arrVisMes)
      }
      arrVisMes.push(venta)
    }
  }

  const idx: SnapshotIndex = {
    visitadoresById,
    labsByVisita,
    visitasByMedico,
    visitasByVisitador,
    primeraVisitaRealizadaPorMedicoDia,
    ventasByMes,
    ventasByMedicoMes,
    ventasByVisitadorMes,
    ventasByMedicoDia,
  }
  snapshotIndexCache.set(s, idx)
  return idx
}

export const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const MESES_LARGO = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

const pad = (n: number) => String(n).padStart(2, '0')
export const diaKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const mesKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

export function fechaDeVisita(v: VisitaBE): Date | null {
  const raw = v.fecha_visita ?? v.fecha_visita_tentativa
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

export function fechaDeVisitaReal(v: VisitaBE): Date | null {
  if (!v.fecha_visita) return null
  const d = new Date(v.fecha_visita)
  return Number.isNaN(d.getTime()) ? null : d
}

export function fechaCorta(v: VisitaBE | null | undefined): string {
  if (!v) return '—'
  const d = fechaDeVisita(v)
  return d ? `${pad(d.getDate())} ${MESES[d.getMonth()]} ${d.getFullYear()}` : '—'
}

export function horaCorta(v: VisitaBE | null | undefined): string {
  if (!v) return '—'
  const d = fechaDeVisita(v)
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '—'
}

export function fechaHoraCorta(v: VisitaBE | null | undefined): string {
  if (!v) return '—'
  const d = fechaDeVisita(v)
  return d ? `${fechaCorta(v)} · ${pad(d.getHours())}:${pad(d.getMinutes())} h` : '—'
}

/** Primer día del mes de una clave `yyyy-mm`. */
export function inicioDeMes(key: string): Date {
  const [y, m] = key.split('-').map(Number)
  return new Date(y || new Date().getFullYear(), (m || 1) - 1, 1)
}

export function finDeMes(key: string): Date {
  const ini = inicioDeMes(key)
  return new Date(ini.getFullYear(), ini.getMonth() + 1, 0, 23, 59, 59, 999)
}

export function etiquetaMes(key: string): string {
  const [y, m] = key.split('-').map(Number)
  if (!y || !m) return key
  return `${MESES_LARGO[m - 1]} ${y}`
}

export function etiquetaMesCorta(key: string): string {
  const [y, m] = key.split('-').map(Number)
  if (!y || !m) return key
  return `${MESES[m - 1]} ${String(y).slice(2)}`
}

/** Últimos N meses, del más viejo al actual. */
export function opcionesMeses(n = 12): { key: string; label: string }[] {
  const hoy = new Date()
  const out: { key: string; label: string }[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1)
    const key = mesKey(d)
    out.push({ key, label: etiquetaMes(key) })
  }
  return out
}

export function mesActual(): string {
  return mesKey(new Date())
}

/**
 * Rango que se pide al microservicio de ventas. Cubre los 18 meses que
 * ofrecen los selectores del panel; el backend filtra por `fechaorden`.
 */
export function rangoVentas(meses = 18): { desde: string; hasta: string } {
  const opciones = opcionesMeses(meses)
  const inicio = inicioDeMes(opciones[0]?.key ?? mesActual())
  const fin = new Date()
  fin.setHours(23, 59, 59, 999)
  return { desde: diaKey(inicio), hasta: diaKey(fin) }
}

/** Semanas calendario (1-7, 8-14, 15-21, 22-fin) de un mes. */
export function semanasDelMes(key: string): { label: string; inicio: Date; fin: Date }[] {
  const ini = inicioDeMes(key)
  const fin = finDeMes(key)
  const cortes = [1, 8, 15, 22, fin.getDate()]
  const out: { label: string; inicio: Date; fin: Date }[] = []
  for (let i = 0; i < 4; i++) {
    const a = new Date(ini.getFullYear(), ini.getMonth(), cortes[i], 0, 0, 0, 0)
    const b = new Date(ini.getFullYear(), ini.getMonth(), cortes[i + 1], 23, 59, 59, 999)
    out.push({ label: `${pad(a.getDate())}-${pad(b.getDate())} ${MESES[a.getMonth()]}`, inicio: a, fin: b })
  }
  return out
}

// ---------------------------------------------------------------------------
// Nombres / direcciones
// ---------------------------------------------------------------------------

export function nombrePersona(p?: Persona | null, fallback = '—'): string {
  if (!p) return fallback
  return [p.nombre, p.primer_apellido, p.segundo_apellido].filter(Boolean).join(' ').trim() || fallback
}

export function nombreMedico(p?: Persona | null, fallback = 'Médico'): string {
  if (!p) return fallback
  const base = nombrePersona(p, fallback)
  return displayMedico(p.sexo, base) || base
}

export function nombreVisitador(v?: VisitadorBE | null): string {
  if (!v) return '—'
  return [v.nombre, v.primer_apellido, v.segundo_apellido].filter(Boolean).join(' ').trim() || v.correo || '—'
}

export function nombreVisitadorPorId(s: AnalyticsSnapshot, id?: number | null): string {
  if (id == null) return 'Sin visitador asignado'
  const v = getIndex(s).visitadoresById.get(id)
  if (v) return nombreVisitador(v)
  const p = s.personas.get(id)
  return p ? nombrePersona(p) : `Visitador #${id}`
}

export function nombreMedicoPorId(s: AnalyticsSnapshot, id?: number | null): string {
  if (id == null) return '—'
  return nombreMedico(s.personas.get(id), `Médico #${id}`)
}

export function especialidadPorMedico(s: AnalyticsSnapshot, m?: MedicoBE | null): string {
  if (!m) return '—'
  return s.especialidades.get(m.especialidad_id)?.nombre ?? '—'
}

export function institucionDeMedico(m?: MedicoBE | null): string {
  return hospitalFromDireccion(m?.direccion) || 'Sin institución'
}

export function nombreInstitucion(s: AnalyticsSnapshot, id?: number | null): string {
  if (id == null) return '—'
  return s.instituciones.get(id)?.nombre ?? `Institución #${id}`
}

export function direccionInstitucion(s: AnalyticsSnapshot, id?: number | null): string {
  if (id == null) return '—'
  const inst = s.instituciones.get(id)
  if (!inst) return 'Sin dirección registrada'
  const u = normalizeUbicaciones(inst.direccion)[0]
  if (!u) return 'Sin dirección registrada'
  return [u.direccion, u.detalle].filter(Boolean).join(' · ') || u.hospital || 'Sin dirección registrada'
}

export function coordsInstitucion(s: AnalyticsSnapshot, id?: number | null): [number, number] | null {
  if (id == null) return null
  const inst = s.instituciones.get(id)
  if (!inst) return null
  return normalizeUbicaciones(inst.direccion).find((u) => u.coords)?.coords ?? null
}

/** Nombre y datos del destino de una visita (médico o institución). */
export function destinoDeVisita(s: AnalyticsSnapshot, v: VisitaBE): {
  nombre: string
  subtitulo: string
  direccion: string
} {
  if (v.id_medico != null) {
    const m = s.medicos.get(v.id_medico)
    return {
      nombre: nombreMedicoPorId(s, v.id_medico),
      subtitulo: especialidadPorMedico(s, m),
      direccion: direccionPrincipal(m),
    }
  }
  if (v.institucion_id != null) {
    const inst = s.instituciones.get(v.institucion_id)
    return {
      nombre: nombreInstitucion(s, v.institucion_id),
      subtitulo: inst?.tipo_contrato ?? 'Institución',
      direccion: direccionInstitucion(s, v.institucion_id),
    }
  }
  return { nombre: 'Sin destino', subtitulo: '—', direccion: '—' }
}

/** Horario de atención guardado en `medico.notas.programacion` (dato del kardex). */
export function horarioDeMedico(m?: MedicoBE | null): string {
  if (!m || !m.notas || typeof m.notas !== 'object' || Array.isArray(m.notas)) return '—'
  const notas = m.notas as Record<string, unknown>
  const valor = notas.programacion ?? notas.horario ?? notas.horario_atencion
  return typeof valor === 'string' && valor.trim() ? valor.trim() : '—'
}

export function descripcionDeMedico(m?: MedicoBE | null): string {
  if (!m || !m.notas || typeof m.notas !== 'object' || Array.isArray(m.notas)) return ''
  const notas = m.notas as Record<string, unknown>
  return typeof notas.descripcion === 'string' ? notas.descripcion : ''
}

/** Observaciones y exigencias guardadas al completar la visita. */
export function observacionesDeVisita(v?: VisitaBE | null): { observaciones: string; exigencias: string } {
  if (!v || v.observacion == null) return { observaciones: '', exigencias: '' }
  let obj: unknown = v.observacion
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj)
    } catch {
      return { observaciones: typeof obj === 'string' ? obj : '', exigencias: '' }
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { observaciones: '', exigencias: '' }
  const rec = obj as Record<string, unknown>
  const texto = (x: unknown) => (typeof x === 'string' ? x.trim() : '')
  return {
    observaciones: texto(rec.observaciones ?? rec.observacion),
    exigencias: texto(rec.exigencias ?? rec.acuerdos),
  }
}

export function duracionTexto(minutos?: number | null): string {
  const m = Number(minutos ?? 0)
  if (!Number.isFinite(m) || m <= 0) return '—'
  if (m < 60) return `${Math.round(m)} min`
  const h = Math.floor(m / 60)
  const resto = Math.round(m % 60)
  return resto > 0 ? `${h} h ${resto} min` : `${h} h`
}

/** Ventana horaria de atención: 10:30-11:00 · 30 min */
export function rangoHorarioVisita(v?: VisitaBE | null): string {
  if (!v || !v.fecha_visita) return '—'
  const d = new Date(v.fecha_visita)
  if (Number.isNaN(d.getTime())) return '—'
  const dur = Number(v.duracion ?? 0)
  const fin = new Date(d.getTime() + (Number.isFinite(dur) ? dur : 0) * 60_000)
  const hhmm = (x: Date) => `${pad(x.getHours())}:${pad(x.getMinutes())}`
  return dur > 0 ? `${hhmm(d)} - ${hhmm(fin)} · ${duracionTexto(dur)}` : `${hhmm(d)} h`
}

export function fechaLargaDeVisita(v?: VisitaBE | null): string {
  if (!v) return '—'
  const d = fechaDeVisita(v)
  if (!d) return '—'
  return `${MESES_LARGO[d.getMonth()].toLowerCase()} ${d.getDate()} de ${d.getFullYear()}`
}

export function codigoVisita(v: VisitaBE): string {
  const d = fechaDeVisita(v)
  const y = d?.getFullYear() ?? new Date().getFullYear()
  const md = d ? `${pad(d.getMonth() + 1)}${pad(d.getDate())}` : '0000'
  return `VIS-${y}-${md}-${v.id}`
}

export type ResumenVisita = {
  boletas: number
  ventas: number
  pacientes: number
  ingresos: number
  labs: VisitaLaboratorioResumenBE[]
  fuente: FuenteComercial
}

/** Totales comerciales de UNA visita. */
export function resumenDeVisita(s: AnalyticsSnapshot, v: VisitaBE): ResumenVisita {
  const labs = labsDeVisita(s, v.id)

  if (s.ventasFuente === 'sales') {
    const ventas = ventasDeVisita(s, v)
    return {
      boletas: ventas.reduce((acc, venta) => acc + itemsDeVenta(venta).length, 0),
      ventas: ventas.length,
      pacientes: new Set(ventas.map((venta) => venta.idpaciente)).size,
      ingresos: Math.round(ventas.reduce((acc, venta) => acc + ingresoDeVenta(venta), 0) * 100) / 100,
      labs,
      fuente: 'sales',
    }
  }

  const ingresos = labs.length > 0
    ? labs.reduce((acc, l) => acc + Number(l.costo) * Number(l.cantidad), 0)
    : Number(v.ingreso ?? 0) || 0
  return {
    boletas: labs.length,
    ventas: labs.length > 0 || ingresos > 0 ? 1 : 0,
    pacientes: labs.reduce((acc, l) => acc + Number(l.cantidad), 0),
    ingresos: Math.round(ingresos * 100) / 100,
    labs,
    fuente: 'crm',
  }
}

/** "3/semana" a partir de un total mensual (4 semanas de referencia). */
export function frecuenciaSemanal(total: number): string {
  const v = Math.round((Number(total) / 4) * 10) / 10
  return `${Number.isInteger(v) ? v : v.toFixed(1)}/semana`
}

export function ubicacionesDeMedico(m?: MedicoBE | null): UbicacionMedico[] {
  return normalizeUbicaciones(m?.direccion)
}

export function direccionPrincipal(m?: MedicoBE | null): string {
  const u = ubicacionesDeMedico(m)[0]
  if (!u) return 'Sin dirección registrada'
  return [u.direccion, u.detalle].filter(Boolean).join(' · ') || u.hospital || 'Sin dirección registrada'
}

export function coordsPrincipales(m?: MedicoBE | null): [number, number] | null {
  const us = ubicacionesDeMedico(m)
  return us.find((u) => u.coords)?.coords ?? null
}

// ---------------------------------------------------------------------------
// Laboratorios / ingresos
// ---------------------------------------------------------------------------

export function labsDeVisita(s: AnalyticsSnapshot, visitaId: number): VisitaLaboratorioResumenBE[] {
  return getIndex(s).labsByVisita.get(visitaId) ?? []
}

export function ingresoDeVisita(s: AnalyticsSnapshot, v: VisitaBE): number {
  return resumenDeVisita(s, v).ingresos
}

export function laboratoriosDeVisitaBE(s: AnalyticsSnapshot, visitaId: number): VisitaLaboratorioBE[] {
  return labsDeVisita(s, visitaId).map((l) => ({
    laboratorio_id: l.laboratorio_id,
    nombre: l.nombre,
    area: l.area,
    costo: l.costo,
    cantidad: l.cantidad,
  }))
}

export function formatMoney(n: number): string {
  const safe = Number.isFinite(n) ? n : 0
  return `$${safe.toLocaleString('es-BO', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

export function formatEntero(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString('es-BO')
}

// ---------------------------------------------------------------------------
// Ventas del microservicio (orden / orderitem / paciente)
// ---------------------------------------------------------------------------

export function fechaDeVenta(venta?: VentaBE | null): Date | null {
  if (!venta?.fechaorden) return null
  const d = new Date(venta.fechaorden)
  return Number.isNaN(d.getTime()) ? null : d
}

export function itemsDeVenta(venta: VentaBE): VentaItemBE[] {
  return Array.isArray(venta.items) ? venta.items : []
}

/** Monto neto de una línea: `montoitem` menos su descuento. */
export function montoNetoItem(item: VentaItemBE): number {
  const monto = Number(item.montoitem) || 0
  const descuento = Number(item.montodescuento) || 0
  return Math.max(0, monto - descuento)
}

export function ingresoDeVenta(venta: VentaBE): number {
  return Number(venta.montototal) || 0
}

/**
 * Visitador al que pertenece una orden. El microservicio de ventas no guarda
 * al visitador: se resuelve con el médico espejado del CRM (`idmedico` =
 * `persona_id`). Si el backend llegara a hidratar `idvisitador`, se usa ese.
 */
export function visitadorDeVenta(s: AnalyticsSnapshot, venta: VentaBE): number | null {
  const directo = (venta as VentaBE & { idvisitador?: number | null }).idvisitador
  if (directo != null) return directo
  return s.medicos.get(venta.idmedico)?.visitador_id ?? null
}

export function ventasEnMes(s: AnalyticsSnapshot, mes: string): VentaBE[] {
  return getIndex(s).ventasByMes.get(mes) ?? []
}

export function ventasDeMedico(s: AnalyticsSnapshot, medicoId: number, mes?: string): VentaBE[] {
  return s.ventas.filter((venta) => {
    if (venta.idmedico !== medicoId) return false
    if (!mes) return true
    const d = fechaDeVenta(venta)
    return d != null && mesKey(d) === mes
  })
}

export function ventasDeVisitador(s: AnalyticsSnapshot, visitadorId: number, mes?: string): VentaBE[] {
  return s.ventas.filter((venta) => {
    if (visitadorDeVenta(s, venta) !== visitadorId) return false
    if (!mes) return true
    const d = fechaDeVenta(venta)
    return d != null && mesKey(d) === mes
  })
}

/**
 * Órdenes que se muestran como resultado comercial de una visita.
 *
 * Una orden no guarda `idvisita`, así que se atribuye por médico + día. Si
 * hubiera varias visitas realizadas del mismo médico el mismo día, todas las
 * órdenes se asignan a la primera para no duplicar totales.
 */
export function ventasDeVisita(s: AnalyticsSnapshot, visita: VisitaBE): VentaBE[] {
  if (visita.id_medico == null || !esRealizada(visita)) return []
  const fecha = fechaDeVisitaReal(visita)
  if (!fecha) return []

  const key = `${visita.id_medico}|${diaKey(fecha)}`
  const idx = getIndex(s)
  if (idx.primeraVisitaRealizadaPorMedicoDia.get(key) !== visita.id) return []

  return idx.ventasByMedicoDia.get(key) ?? []
}

function normalizarTexto(texto: string): string {
  return texto.trim().toLowerCase()
}

function areasDeExamen(s: AnalyticsSnapshot): Map<string, string> {
  const areas = new Map<string, string>()
  for (const lab of s.labs) {
    const key = normalizarTexto(lab.nombre)
    if (!areas.has(key)) areas.set(key, lab.area)
  }
  return areas
}

type FilaExamen = { nombre: string; area: string; unidades: number; lineas: number; ingresos: number }

function topExamenesDeVentas(
  s: AnalyticsSnapshot,
  ventas: VentaBE[],
  limite = 8,
): FilaExamen[] {
  const areas = areasDeExamen(s)
  const mapa = new Map<string, FilaExamen>()
  for (const venta of ventas) {
    for (const item of itemsDeVenta(venta)) {
      const nombre = (item.descripcion || '').trim() || 'Sin descripción'
      const key = normalizarTexto(nombre)
      const actual = mapa.get(key) ?? {
        nombre,
        area: areas.get(key) ?? 'Laboratorio',
        unidades: 0,
        lineas: 0,
        ingresos: 0,
      }
      actual.unidades += 1
      actual.lineas += 1
      actual.ingresos += montoNetoItem(item)
      mapa.set(key, actual)
    }
  }
  return [...mapa.values()]
    .sort((a, b) => b.unidades - a.unidades || b.ingresos - a.ingresos)
    .slice(0, limite)
}

// ---------------------------------------------------------------------------
// Métricas por periodo
// ---------------------------------------------------------------------------

export type PuntoSemana = {
  label: string
  visitas: number
  ventas: number
  papeletas: number
  pacientes: number
  ingresos: number
}

export type MetricasPeriodo = {
  visitas: number
  papeletas: number
  ventas: number
  pacientes: number
  ingresos: number
  porSemana: PuntoSemana[]
}

export const metricasVacias = (mes = mesActual()): MetricasPeriodo => ({
  visitas: 0,
  papeletas: 0,
  ventas: 0,
  pacientes: 0,
  ingresos: 0,
  porSemana: semanasDelMes(mes).map((s) => ({
    label: s.label,
    visitas: 0,
    ventas: 0,
    papeletas: 0,
    pacientes: 0,
    ingresos: 0,
  })),
})

export type AlcanceMetricas = {
  medicoId?: number | null
  visitadorId?: number | null
}

function indiceSemana(semanas: { inicio: Date; fin: Date }[], d: Date): number {
  return semanas.findIndex((sem) => d >= sem.inicio && d <= sem.fin)
}

/**
 * Calcula las métricas de un período. `visitas` puede venir ya filtrada por
 * médico/visitador: de ahí sale el conteo de visitas del CRM. Los indicadores
 * comerciales salen de las órdenes de venta cuando `ventasFuente='sales'`; si
 * no, se conserva el respaldo de `visita_laboratorio`.
 */
export function calcularMetricas(
  s: AnalyticsSnapshot,
  visitas: VisitaBE[],
  mes: string,
  alcance: AlcanceMetricas = {},
): MetricasPeriodo {
  const out = metricasVacias(mes)
  const semanas = semanasDelMes(mes)

  // Visitas realizadas del CRM.
  for (const v of visitas) {
    if (!esRealizada(v)) continue
    const d = fechaDeVisitaReal(v)
    if (!d || mesKey(d) !== mes) continue
    out.visitas += 1
    const idx = indiceSemana(semanas, d)
    if (idx >= 0) out.porSemana[idx].visitas += 1
  }

  const snapIdx = getIndex(s)

  if (s.ventasFuente === 'sales') {
    let ventas: VentaBE[]
    if (alcance.medicoId != null && alcance.visitadorId == null) {
      ventas = snapIdx.ventasByMedicoMes.get(`${alcance.medicoId}|${mes}`) ?? []
    } else if (alcance.visitadorId != null && alcance.medicoId == null) {
      ventas = snapIdx.ventasByVisitadorMes.get(`${alcance.visitadorId}|${mes}`) ?? []
    } else if (alcance.medicoId == null && alcance.visitadorId == null) {
      ventas = snapIdx.ventasByMes.get(mes) ?? []
    } else {
      const base = snapIdx.ventasByMedicoMes.get(`${alcance.medicoId}|${mes}`) ?? []
      ventas = base.filter((venta) => visitadorDeVenta(s, venta) === alcance.visitadorId)
    }

    out.ventas = ventas.length
    out.papeletas = ventas.reduce((acc, venta) => acc + itemsDeVenta(venta).length, 0)
    out.pacientes = new Set(ventas.map((venta) => venta.idpaciente)).size
    out.ingresos = ventas.reduce((acc, venta) => acc + ingresoDeVenta(venta), 0)

    const pacientesSemana = semanas.map(() => new Set<number>())
    for (const venta of ventas) {
      const d = fechaDeVenta(venta)
      if (!d) continue
      const idx = indiceSemana(semanas, d)
      if (idx < 0) continue
      const punto = out.porSemana[idx]
      punto.ventas += 1
      punto.papeletas += itemsDeVenta(venta).length
      punto.ingresos += ingresoDeVenta(venta)
      pacientesSemana[idx].add(venta.idpaciente)
    }
    out.porSemana.forEach((punto, i) => { punto.pacientes = pacientesSemana[i].size })
  } else {
    // Respaldo: estudios cargados en la visita del CRM.
    const porVisita = snapIdx.labsByVisita

    for (const v of visitas) {
      if (!esRealizada(v)) continue
      const d = fechaDeVisitaReal(v)
      if (!d || mesKey(d) !== mes) continue
      const propios = porVisita.get(v.id) ?? []
      const ingreso = propios.length > 0
        ? propios.reduce((acc, l) => acc + Number(l.costo) * Number(l.cantidad), 0)
        : Number(v.ingreso ?? 0) || 0
      out.ingresos += ingreso
      if (propios.length > 0) {
        out.papeletas += propios.length
        out.ventas += 1
        out.pacientes += propios.reduce((acc, l) => acc + Number(l.cantidad), 0)
      } else if (ingreso > 0) {
        out.ventas += 1
      }

      const idx = indiceSemana(semanas, d)
      if (idx >= 0) {
        const p = out.porSemana[idx]
        p.ingresos += ingreso
        if (propios.length > 0) {
          p.ventas += 1
          p.papeletas += propios.length
          p.pacientes += propios.reduce((acc, l) => acc + Number(l.cantidad), 0)
        }
      }
    }
  }

  out.ingresos = Math.round(out.ingresos * 100) / 100
  out.porSemana.forEach((p) => { p.ingresos = Math.round(p.ingresos * 100) / 100 })
  return out
}

export function metricasDeMedico(s: AnalyticsSnapshot, medicoId: number, mes: string): MetricasPeriodo {
  return calcularMetricas(
    s,
    getIndex(s).visitasByMedico.get(medicoId) ?? [],
    mes,
    { medicoId },
  )
}

export function metricasDeVisitador(s: AnalyticsSnapshot, visitadorId: number, mes: string): MetricasPeriodo {
  return calcularMetricas(
    s,
    getIndex(s).visitasByVisitador.get(visitadorId) ?? [],
    mes,
    { visitadorId },
  )
}

/**
 * Mes de referencia para los tableros: si el mes en curso ya tiene visitas
 * realizadas o ventas registradas se usa ese; si no, el último mes con
 * actividad (visitas o ventas). Evita abrir las vistas en cero tras un
 * período sin campo.
 */
export function ultimoMesConVisitas(s: AnalyticsSnapshot, fallback = mesActual()): string {
  const delMes = calcularMetricas(s, s.visitas, fallback)
  if (delMes.visitas > 0 || delMes.ventas > 0) return fallback

  const claves = new Set<string>()
  s.visitas
    .filter(esRealizada)
    .map((v) => fechaDeVisitaReal(v))
    .filter((d): d is Date => d != null)
    .forEach((d) => claves.add(mesKey(d)))
  s.ventas
    .map((v) => fechaDeVenta(v))
    .filter((d): d is Date => d != null)
    .forEach((d) => claves.add(mesKey(d)))

  const ordenadas = [...claves].sort()
  return ordenadas[ordenadas.length - 1] ?? fallback
}

export function ultimaVisitaDeMedico(s: AnalyticsSnapshot, medicoId: number): VisitaBE | null {
  const realizadas = s.visitas
    .filter((v) => v.id_medico === medicoId && esRealizada(v) && fechaDeVisitaReal(v))
    .sort((a, b) => (fechaDeVisitaReal(b)?.getTime() ?? 0) - (fechaDeVisitaReal(a)?.getTime() ?? 0))
  return realizadas[0] ?? null
}

export function visitasDeMedico(s: AnalyticsSnapshot, medicoId: number): VisitaBE[] {
  return s.visitas
    .filter((v) => v.id_medico === medicoId)
    .sort((a, b) => (fechaDeVisita(b)?.getTime() ?? 0) - (fechaDeVisita(a)?.getTime() ?? 0))
}

export type ResumenMedico = {
  id: number
  nombre: string
  especialidad: string
  institucion: string
  visitadorId: number | null
  visitador: string
  activo: boolean
  metrica: MetricasPeriodo
}

export function resumenMedicos(s: AnalyticsSnapshot, mes: string): ResumenMedico[] {
  const porMedico = getIndex(s).visitasByMedico
  return [...s.medicos.values()]
    .filter((m) => m.status !== false)
    .map((m) => {
      const p = s.personas.get(m.persona_id)
      return {
        id: m.persona_id,
        nombre: nombreMedico(p, `Médico #${m.persona_id}`),
        especialidad: especialidadPorMedico(s, m),
        institucion: institucionDeMedico(m),
        visitadorId: m.visitador_id ?? null,
        visitador: nombreVisitadorPorId(s, m.visitador_id),
        activo: m.status !== false,
        metrica: calcularMetricas(s, porMedico.get(m.persona_id) ?? [], mes, {
          medicoId: m.persona_id,
        }),
      }
    })
}

// ---------------------------------------------------------------------------
// Rankings / series para gráficos
// ---------------------------------------------------------------------------

export type FilaRanking = { id: number; nombre: string; valor: number; extra?: string }

export function topExamenes(
  s: AnalyticsSnapshot,
  filtroVisitas: Set<number> | null,
  limite = 8,
  mesesFiltro?: Set<string>,
): FilaExamen[] {
  if (s.ventasFuente === 'sales') {
    let meses = mesesFiltro
    if (!meses && filtroVisitas) {
      meses = new Set<string>()
      for (const v of s.visitas) {
        if (!filtroVisitas.has(v.id)) continue
        const d = fechaDeVisitaReal(v)
        if (d) meses.add(mesKey(d))
      }
    }
    const ventas = meses
      ? s.ventas.filter((venta) => {
          const d = fechaDeVenta(venta)
          return d != null && meses!.has(mesKey(d))
        })
      : s.ventas
    return topExamenesDeVentas(s, ventas, limite)
  }

  const map = new Map<string, FilaExamen>()
  for (const l of s.labs) {
    if (mesesFiltro) {
      const d = l.fecha_visita ? new Date(l.fecha_visita) : null
      if (!d || Number.isNaN(d.getTime()) || !mesesFiltro.has(mesKey(d))) continue
    } else if (filtroVisitas && !filtroVisitas.has(l.visita_id)) {
      continue
    }
    const key = normalizarTexto(l.nombre)
    const cur = map.get(key) ?? { nombre: l.nombre, area: l.area, unidades: 0, lineas: 0, ingresos: 0 }
    cur.unidades += Number(l.cantidad)
    cur.lineas += 1
    cur.ingresos += Number(l.costo) * Number(l.cantidad)
    map.set(key, cur)
  }
  return [...map.values()]
    .sort((a, b) => b.unidades - a.unidades || b.ingresos - a.ingresos)
    .slice(0, limite)
}

export function visitasRealizadasEnMes(s: AnalyticsSnapshot, mes: string): VisitaBE[] {
  return s.visitas.filter((v) => {
    if (!esRealizada(v)) return false
    const d = fechaDeVisitaReal(v)
    return d != null && mesKey(d) === mes
  })
}

export function topMedicosPorIngreso(s: AnalyticsSnapshot, mes: string, limite = 8): FilaRanking[] {
  return resumenMedicos(s, mes)
    .filter((m) => m.metrica.visitas > 0 || m.metrica.ingresos > 0)
    .map((m) => ({ id: m.id, nombre: m.nombre, valor: m.metrica.ingresos, extra: m.especialidad }))
    .sort((a, b) => b.valor - a.valor)
    .slice(0, limite)
}

export function topMedicosPorVisitas(s: AnalyticsSnapshot, mes: string, limite = 8): FilaRanking[] {
  return resumenMedicos(s, mes)
    .filter((m) => m.metrica.visitas > 0)
    .map((m) => ({ id: m.id, nombre: m.nombre, valor: m.metrica.visitas, extra: m.especialidad }))
    .sort((a, b) => b.valor - a.valor)
    .slice(0, limite)
}

export function topVisitadores(s: AnalyticsSnapshot, mes: string, limite = 8): FilaRanking[] {
  const ids = new Set<number>(s.visitadores.map((v) => v.persona_id))
  s.visitas.forEach((v) => ids.add(v.id_visitador))
  return [...ids]
    .map((id) => {
      const metrica = metricasDeVisitador(s, id, mes)
      return {
        id,
        nombre: nombreVisitadorPorId(s, id),
        valor: metrica.visitas,
        extra: formatMoney(metrica.ingresos),
      }
    })
    .filter((r) => r.valor > 0)
    .sort((a, b) => b.valor - a.valor)
    .slice(0, limite)
}

export type FilaMedicoPorVisitador = {
  visitadorId: number
  visitador: string
  medico: string
  ventas: number
  ingresos: number
}

/**
 * El médico con más ventas de cada visitador en el mes. Cuando el
 * microservicio de ventas está disponible se usa `orden`; si no, se conserva
 * el conteo de visitas del CRM como respaldo.
 */
export function topMedicoPorVisitador(
  s: AnalyticsSnapshot,
  mes: string,
  limiteVisitadores = 8,
): FilaMedicoPorVisitador[] {
  if (s.ventasFuente === 'sales') {
    const porVisitador = new Map<number, Map<number, { ventas: number; ingresos: number }>>()
    for (const venta of ventasEnMes(s, mes)) {
      const visitadorId = visitadorDeVenta(s, venta)
      if (visitadorId == null) continue
      const medicos = porVisitador.get(visitadorId) ?? new Map<number, { ventas: number; ingresos: number }>()
      const actual = medicos.get(venta.idmedico) ?? { ventas: 0, ingresos: 0 }
      actual.ventas += 1
      actual.ingresos += ingresoDeVenta(venta)
      medicos.set(venta.idmedico, actual)
      porVisitador.set(visitadorId, medicos)
    }
    return [...porVisitador.entries()]
      .map(([visitadorId, medicos]) => {
        const top = [...medicos.entries()].sort(
          (a, b) => b[1].ventas - a[1].ventas || b[1].ingresos - a[1].ingresos,
        )[0]
        if (!top) return null
        const [medicoId, stats] = top
        return {
          visitadorId,
          visitador: nombreVisitadorPorId(s, visitadorId),
          medico: nombreMedicoPorId(s, medicoId),
          ventas: stats.ventas,
          ingresos: stats.ingresos,
        }
      })
      .filter((fila): fila is FilaMedicoPorVisitador => fila != null)
      .sort((a, b) => b.ventas - a.ventas || b.ingresos - a.ingresos)
      .slice(0, limiteVisitadores)
  }

  const porVisitador = new Map<number, Map<number, number>>()
  for (const v of visitasRealizadasEnMes(s, mes)) {
    if (v.id_medico == null) continue
    const m = porVisitador.get(v.id_visitador) ?? new Map<number, number>()
    m.set(v.id_medico, (m.get(v.id_medico) ?? 0) + 1)
    porVisitador.set(v.id_visitador, m)
  }
  return [...porVisitador.entries()]
    .map(([visitadorId, medicos]) => {
      const [medicoId, visitas] = [...medicos.entries()].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]
      return {
        visitadorId,
        visitador: nombreVisitadorPorId(s, visitadorId),
        medico: nombreMedicoPorId(s, medicoId),
        ventas: visitas,
        ingresos: 0,
      }
    })
    .sort((a, b) => b.ventas - a.ventas)
    .slice(0, limiteVisitadores)
}

/**
 * Ranking de médicos de un visitador. Con ventas disponibles se ordena por
 * cantidad de órdenes y se muestra el ingreso; sin ventas, por visitas.
 */
export function rankingMedicosPorVisitador(
  s: AnalyticsSnapshot,
  mes: string,
  visitadorId?: number | null,
): FilaRanking[] {
  if (s.ventasFuente === 'sales') {
    const acumulado = new Map<number, { ventas: number; ingresos: number }>()
    for (const venta of ventasEnMes(s, mes)) {
      if (visitadorId != null && visitadorDeVenta(s, venta) !== visitadorId) continue
      const actual = acumulado.get(venta.idmedico) ?? { ventas: 0, ingresos: 0 }
      actual.ventas += 1
      actual.ingresos += ingresoDeVenta(venta)
      acumulado.set(venta.idmedico, actual)
    }
    return [...acumulado.entries()]
      .map(([id, stats]) => ({
        id,
        nombre: nombreMedicoPorId(s, id),
        valor: stats.ventas,
        extra: formatMoney(stats.ingresos),
      }))
      .sort((a, b) => b.valor - a.valor)
      .slice(0, 8)
  }

  const acumulado = new Map<number, { visitas: number; ingresos: number }>()
  for (const v of visitasRealizadasEnMes(s, mes)) {
    if (v.id_medico == null) continue
    if (visitadorId != null && v.id_visitador !== visitadorId) continue
    const actual = acumulado.get(v.id_medico) ?? { visitas: 0, ingresos: 0 }
    actual.visitas += 1
    actual.ingresos += resumenDeVisita(s, v).ingresos
    acumulado.set(v.id_medico, actual)
  }
  return [...acumulado.entries()]
    .map(([id, stats]) => ({
      id,
      nombre: nombreMedicoPorId(s, id),
      valor: stats.visitas,
      extra: formatMoney(stats.ingresos),
    }))
    .sort((a, b) => b.valor - a.valor)
    .slice(0, 8)
}

/** El examen más solicitado por cada médico (top médicos del mes). */
export function topLaboratorioPorMedico(
  s: AnalyticsSnapshot,
  mes: string,
  limiteMedicos = 6,
): { medicoId: number; medico: string; laboratorio: string; area: string; unidades: number }[] {
  if (s.ventasFuente === 'sales') {
    const ventasPorMedico = new Map<number, VentaBE[]>()
    for (const venta of ventasEnMes(s, mes)) {
      const arr = ventasPorMedico.get(venta.idmedico) ?? []
      arr.push(venta)
      ventasPorMedico.set(venta.idmedico, arr)
    }
    const topIds = [...ventasPorMedico.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, limiteMedicos)
      .map(([id]) => id)

    return topIds.map((medicoId) => {
      const top = topExamenesDeVentas(s, ventasPorMedico.get(medicoId) ?? [], 1)[0]
      return {
        medicoId,
        medico: nombreMedicoPorId(s, medicoId),
        laboratorio: top?.nombre ?? 'Sin estudios',
        area: top?.area ?? '—',
        unidades: top?.unidades ?? 0,
      }
    })
  }

  const visitas = visitasRealizadasEnMes(s, mes)
  const visitasPorMedico = new Map<number, Set<number>>()
  for (const v of visitas) {
    if (v.id_medico == null) continue
    const set = visitasPorMedico.get(v.id_medico) ?? new Set<number>()
    set.add(v.id)
    visitasPorMedico.set(v.id_medico, set)
  }
  const topIds = [...visitasPorMedico.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, limiteMedicos)
    .map(([id]) => id)

  return topIds.map((medicoId) => {
    const ids = visitasPorMedico.get(medicoId) ?? new Set<number>()
    const examenes = topExamenes(s, ids, 1)
    const top = examenes[0]
    return {
      medicoId,
      medico: nombreMedicoPorId(s, medicoId),
      laboratorio: top?.nombre ?? 'Sin estudios',
      area: top?.area ?? '—',
      unidades: top?.unidades ?? 0,
    }
  })
}

/** Serie de visitas por mes calendario del año en curso. */
export function visitasPorMesDelAnio(visitas: VisitaBE[], anio = new Date().getFullYear()): { label: string; valor: number }[] {
  return MESES.map((label, i) => {
    const valor = visitas.filter((v) => {
      if (!esRealizada(v)) return false
      const d = fechaDeVisitaReal(v)
      return d != null && d.getFullYear() === anio && d.getMonth() === i
    }).length
    return { label, valor }
  })
}

/** Últimas N semanas móviles (bloques de 7 días) con visitas realizadas. */
export function visitasPorSemana(visitas: VisitaBE[], semanas = 8): { label: string; valor: number }[] {
  const hoy = new Date()
  hoy.setHours(0, 0, 0, 0)
  const out: { label: string; valor: number }[] = []
  for (let s = semanas - 1; s >= 0; s--) {
    const fin = new Date(hoy)
    fin.setDate(fin.getDate() - s * 7)
    fin.setHours(23, 59, 59, 999)
    const ini = new Date(fin)
    ini.setDate(ini.getDate() - 6)
    ini.setHours(0, 0, 0, 0)
    const valor = visitas.filter((v) => {
      if (!esRealizada(v)) return false
      const d = fechaDeVisitaReal(v)
      return d != null && d >= ini && d <= fin
    }).length
    out.push({ label: `${pad(ini.getDate())}/${pad(ini.getMonth() + 1)}`, valor })
  }
  return out
}

/** Distribución de visitas realizadas por especialidad del médico. */
export function visitasPorEspecialidad(
  s: AnalyticsSnapshot,
  mes?: string,
): { label: string; valor: number; color: string }[] {
  const colores = ['#0e9a9e', '#f59e0b', '#7c3aed', '#1B2A4E', '#e94e6b', '#7ed3b2', '#2563eb', '#8a9ab5']
  const map = new Map<string, number>()
  for (const v of s.visitas) {
    if (!esRealizada(v) || v.id_medico == null) continue
    if (mes) {
      const d = fechaDeVisitaReal(v)
      if (!d || mesKey(d) !== mes) continue
    }
    const m = s.medicos.get(v.id_medico)
    const nombre = especialidadPorMedico(s, m)
    map.set(nombre, (map.get(nombre) ?? 0) + 1)
  }
  const filas = [...map.entries()]
    .map(([label, valor]) => ({ label, valor }))
    .sort((a, b) => b.valor - a.valor)
  const top = filas.slice(0, 6)
  const resto = filas.slice(6).reduce((acc, f) => acc + f.valor, 0)
  if (resto > 0) top.push({ label: 'Otras', valor: resto })
  return top.map((f, i) => ({ ...f, color: colores[i % colores.length] }))
}

/** Cumplimiento de meta mensual (20 visitas) por visitador. */
export function metasPorVisitador(
  s: AnalyticsSnapshot,
  mes: string,
  meta = 20,
): { id: number; nombre: string; visitas: number; porcentaje: number; color: string }[] {
  const colores = ['#7ed3b2', '#0e9a9e', '#f59e0b', '#e94e6b']
  return topVisitadores(s, mes, 8)
    .map((r, i) => ({
      id: r.id,
      nombre: r.nombre,
      visitas: r.valor,
      porcentaje: Math.min(100, Math.round((r.valor / Math.max(1, meta)) * 100)),
      color: colores[i % colores.length],
    }))
    .sort((a, b) => b.porcentaje - a.porcentaje)
}

// ---------------------------------------------------------------------------
// Carga y caché
// ---------------------------------------------------------------------------

let cache: { at: number; promise: Promise<AnalyticsSnapshot> } | null = null
const CACHE_MS = 90_000

export function invalidarAnalytics() {
  cache = null
}

async function cargarLabsDeRespaldo(visitas: VisitaBE[]): Promise<VisitaLaboratorioResumenBE[]> {
  const realizadas = visitas.filter(esRealizada).slice(0, 120)
  const resultados = await Promise.allSettled(
    realizadas.map((v) => visitaService.getLaboratorios(v.id)),
  )
  const out: VisitaLaboratorioResumenBE[] = []
  resultados.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const v = realizadas[i]
    for (const l of r.value) {
      out.push({
        visita_id: v.id,
        fecha_visita: v.fecha_visita,
        id_medico: v.id_medico,
        id_visitador: v.id_visitador,
        laboratorio_id: l.laboratorio_id,
        nombre: l.nombre,
        area: l.area,
        costo: l.costo,
        cantidad: l.cantidad,
      })
    }
  })
  return out
}

type VentasCargadas = {
  ventas: VentaBE[]
  fuente: FuenteComercial
  estado: EstadoVentas
}

async function cargarVentas(query: VentasQuery): Promise<VentasCargadas> {
  try {
    const data = await ventaService.analitica(query)
    if (!data?.disponible) {
      return { ventas: [], fuente: 'crm', estado: 'error' }
    }
    const ventas = Array.isArray(data.ordenes) ? data.ordenes : []
    return {
      ventas,
      fuente: ventas.length > 0 ? 'sales' : 'crm',
      estado: ventas.length > 0 ? 'ok' : 'sin-datos',
    }
  } catch {
    return { ventas: [], fuente: 'crm', estado: 'error' }
  }
}

/**
 * Carga todo lo que necesitan las vistas administrativas. Usa `allSettled`:
 * si una fuente falla (p. ej. el endpoint nuevo de laboratorios), las demás
 * siguen disponibles y la vista muestra lo que sí pudo leer.
 */
export function getAnalyticsSnapshot(force = false): Promise<AnalyticsSnapshot> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.promise

  const promise = (async (): Promise<AnalyticsSnapshot> => {
    const [rv, rl, rm, rp, rt, re, ri, rventas] = await Promise.allSettled([
      visitaService.list({ sinFirma: true }),
      visitaService.getLaboratoriosResumen(),
      medicoService.list(),
      personaService.list(),
      visitadorService.list(),
      especialidadService.list(),
      institucionService.list(),
      cargarVentas(rangoVentas()),
    ])

    const visitas = rv.status === 'fulfilled' && Array.isArray(rv.value) ? rv.value : []
    let labs = rl.status === 'fulfilled' && Array.isArray(rl.value) ? rl.value : []
    if (rl.status === 'rejected') {
      labs = await cargarLabsDeRespaldo(visitas)
    }

    const personas = new Map<number, Persona>()
    if (rp.status === 'fulfilled' && Array.isArray(rp.value)) {
      rp.value.forEach((p) => personas.set(p.id, p))
    }

    const medicos = new Map<number, MedicoBE>()
    if (rm.status === 'fulfilled' && Array.isArray(rm.value)) {
      rm.value.forEach((m) => medicos.set(m.persona_id, m))
    }

    const visitadores = rt.status === 'fulfilled' && Array.isArray(rt.value) ? rt.value : []

    const especialidades = new Map<number, Especialidad>()
    if (re.status === 'fulfilled' && Array.isArray(re.value)) {
      re.value.forEach((e) => especialidades.set(e.id, e))
    }

    const instituciones = new Map<number, InstitucionBE>()
    if (ri.status === 'fulfilled' && Array.isArray(ri.value)) {
      ri.value.forEach((i) => instituciones.set(i.id, i))
    }

    const ventasCargadas: VentasCargadas = rventas.status === 'fulfilled'
      ? rventas.value
      : { ventas: [], fuente: 'crm', estado: 'error' }

    return {
      visitas,
      labs,
      ventas: ventasCargadas.ventas,
      ventasFuente: ventasCargadas.fuente,
      ventasEstado: ventasCargadas.estado,
      personas,
      medicos,
      visitadores,
      especialidades,
      instituciones,
    }
  })()

  cache = { at: Date.now(), promise }
  promise.catch(() => { cache = null })
  return promise
}

/**
 * Variante liviana para el detalle del visitador: no llama endpoints
 * exclusivos de admin (`/api/visitadores`) y solo resuelve el médico abierto.
 */
export async function getDetalleMedicoVisitador(medicoId: number): Promise<{
  medico: MedicoBE | null
  persona: Persona | null
  visitador: Persona | null
  especialidad: Especialidad | null
  visitas: VisitaBE[]
  labs: VisitaLaboratorioResumenBE[]
  ventas: VentaBE[]
  ventasFuente: FuenteComercial
  ventasEstado: EstadoVentas
}> {
  const [rm, rp, rv, rl, re, rventas] = await Promise.allSettled([
    medicoService.getById(medicoId),
    personaService.getById(medicoId),
    visitaService.list({ idMedico: medicoId, sinFirma: true }),
    visitaService.getLaboratoriosResumen(),
    especialidadService.list(),
    cargarVentas({ ...rangoVentas(), idmedico: medicoId }),
  ])

  const medico = rm.status === 'fulfilled' ? rm.value : null
  const persona = rp.status === 'fulfilled' ? rp.value : null
  const visitas = rv.status === 'fulfilled' && Array.isArray(rv.value)
    ? rv.value.filter((v) => v.id_medico === medicoId)
    : []
  let labs = rl.status === 'fulfilled' && Array.isArray(rl.value) ? rl.value : []
  if (rl.status === 'rejected') {
    labs = await cargarLabsDeRespaldo(visitas)
  }

  const especialidades = re.status === 'fulfilled' && Array.isArray(re.value) ? re.value : []
  const especialidad = medico ? especialidades.find((e) => e.id === medico.especialidad_id) ?? null : null
  const visitador = medico?.visitador_id
    ? await personaService.getById(medico.visitador_id).catch(() => null)
    : null

  const ventasCargadas: VentasCargadas = rventas.status === 'fulfilled'
    ? rventas.value
    : { ventas: [], fuente: 'crm', estado: 'error' }

  return {
    medico,
    persona,
    visitador,
    especialidad,
    visitas,
    labs,
    ventas: ventasCargadas.ventas,
    ventasFuente: ventasCargadas.fuente,
    ventasEstado: ventasCargadas.estado,
  }
}
