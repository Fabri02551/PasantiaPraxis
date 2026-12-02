import { ApiError } from '../../core/lib/api'
import { storage } from '../../core/lib/storage'
import type { Ciudad } from '../../core/services/ciudad.service'
import type { LaboratorioPrecioBE } from '../../core/services/laboratorio.service'
import {
  visitaService,
  type AddLaboratorioPayload,
  type RegistrarVisitaPayload,
} from '../../core/services/visita.service'
import type { VisitaResuelta } from '../hooks/useMisVisitas'

/**
 * Motor ligero de operación Offline para Visitadores:
 *
 * 1. Ventana Semanal Compacta (hoy - 2 días hasta hoy + 7 días, tope 120 visitas):
 *    - Cubre la ruta de hoy, toda la semana en curso y vencidas recientes sin
 *      inflar el almacenamiento del teléfono (~15 KB de visitas + ~40 KB de precios).
 * 2. Cola Outbox de Visitas Completadas:
 *    - Si el visitador completa una visita sin señal, guarda el payload + firma
 *      compactada + cotización en `praxis_offline_outbox_v1`.
 *    - En cuanto vuelve la red, sube todo en orden y limpia la cola para liberar caché.
 */

const PACK_KEY = 'praxis_offline_pack_v1'
const PRECIOS_KEY = 'praxis_offline_precios_v1'
const OUTBOX_KEY = 'praxis_offline_outbox_v1'
const COTIZ_DRAFT_KEY = 'praxis_offline_cotiz_v1'

export const EVENTO_OFFLINE_CAMBIO = 'praxis-offline-change'
export const EVENTO_OFFLINE_SYNCED = 'praxis-offline-synced'

const DIAS_ATRAS = 2
const DIAS_ADELANTE = 7
const MAX_VISITAS_CACHE = 120
const PRECIOS_TTL_MS = 30 * 60 * 1000 // refresca precios máx. cada 30 min

export interface OfflinePack {
  personaId: number
  guardadoEn: string
  miCiudad: { id: number; nombre: string } | null
  ciudades: Ciudad[]
  visitas: VisitaResuelta[]
}

interface PreciosCacheMap {
  // clave = String(ciudadId ?? 0)
  [ciudadKey: string]: {
    guardadoEnMs: number
    items: LaboratorioPrecioBE[]
  }
}

export interface OutboxVisitaItem {
  visitaId: number
  personaId: number | null
  destinoNombre: string
  guardadaEn: string
  laboratorios: AddLaboratorioPayload[]
  registrarPayload: RegistrarVisitaPayload
}

const pad = (n: number) => String(n).padStart(2, '0')
const dateKeyLocal = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function rangoVentanaSemanal(): { minKey: string; maxKey: string } {
  const ahora = new Date()
  const desde = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - DIAS_ATRAS)
  const hasta = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() + DIAS_ADELANTE)
  return { minKey: dateKeyLocal(desde), maxKey: dateKeyLocal(hasta) }
}

/** Distingue caída de red / modo offline de un error HTTP real del backend (400/401/500). */
export function esErrorDeRed(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (err instanceof ApiError) return false
  if (err instanceof TypeError) return true
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed')
  )
}

function emitirCambio() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENTO_OFFLINE_CAMBIO))
  }
}

/* ---------- 1. Pack Semanal de Visitas ---------- */

export function guardarPackSemanal(params: {
  personaId: number
  miCiudad: { id: number; nombre: string } | null
  ciudades: Ciudad[]
  todasLasVisitas: VisitaResuelta[]
}) {
  try {
    const { minKey, maxKey } = rangoVentanaSemanal()
    const hoyStr = dateKeyLocal(new Date())

    const filtradas = params.todasLasVisitas
      .filter((v) => {
        if (!v.fecha) return false
        // Guardamos pendientes dentro de [-2d, +7d] y las realizadas de hoy
        if (!v.registrada && v.fecha >= minKey && v.fecha <= maxKey) return true
        if (v.registrada && v.fecha === hoyStr) return true
        return false
      })
      .slice(0, MAX_VISITAS_CACHE)

    const pack: OfflinePack = {
      personaId: params.personaId,
      guardadoEn: new Date().toISOString(),
      miCiudad: params.miCiudad,
      ciudades: params.ciudades.slice(0, 40),
      visitas: filtradas,
    }
    localStorage.setItem(PACK_KEY, JSON.stringify(pack))
  } catch {
    /* cuota llena o modo privado estricto */
  }
}

export function leerPackSemanal(personaId?: number | null): OfflinePack | null {
  try {
    const raw = localStorage.getItem(PACK_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as OfflinePack
    if (!parsed || !Array.isArray(parsed.visitas)) return null
    if (personaId != null && parsed.personaId !== personaId) return null
    return parsed
  } catch {
    return null
  }
}

export function buscarVisitaEnCache(visitaId: number): VisitaResuelta | null {
  const pack = leerPackSemanal()
  if (!pack) return null
  return pack.visitas.find((v) => v.id === visitaId) ?? null
}

/* ---------- 2. Catálogo Ligero de Precios de Laboratorio ---------- */

function leerMapaPrecios(): PreciosCacheMap {
  try {
    const raw = localStorage.getItem(PRECIOS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as PreciosCacheMap) : {}
  } catch {
    return {}
  }
}

export function necesitaRefrescarPrecios(ciudadId: number | null | undefined): boolean {
  const key = String(ciudadId ?? 0)
  const actual = leerMapaPrecios()[key]
  if (!actual || !Array.isArray(actual.items) || actual.items.length === 0) return true
  return Date.now() - actual.guardadoEnMs > PRECIOS_TTL_MS
}

export function guardarPreciosEnCache(
  ciudadId: number | null | undefined,
  items: LaboratorioPrecioBE[],
) {
  try {
    const key = String(ciudadId ?? 0)
    // Solo mantenemos máximo 2 ciudades recientes para no acumular caché innecesario
    const mapa = leerMapaPrecios()
    const entradas = Object.entries(mapa)
      .filter(([k]) => k !== key)
      .sort((a, b) => b[1].guardadoEnMs - a[1].guardadoEnMs)
      .slice(0, 1)

    const compacto: PreciosCacheMap = Object.fromEntries(entradas)
    compacto[key] = {
      guardadoEnMs: Date.now(),
      items: items.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        area: p.area,
        clave: p.clave,
        costo: p.costo,
        comision_extra: p.comision_extra,
      })),
    }
    localStorage.setItem(PRECIOS_KEY, JSON.stringify(compacto))
  } catch {
    /* ignore */
  }
}

export function leerPreciosDeCache(ciudadId: number | null | undefined): LaboratorioPrecioBE[] {
  const mapa = leerMapaPrecios()
  const exacto = mapa[String(ciudadId ?? 0)]?.items
  if (exacto && exacto.length > 0) return exacto
  // Fallback a cualquier catálogo cacheado si el médico no tenía ciudad asignada
  const cualquiera = Object.values(mapa)[0]?.items
  return cualquiera ?? []
}

/* ---------- 3. Borradores de Cotización y Cola Outbox Offline ---------- */

export function guardarCotizacionLocal(visitaId: number, items: AddLaboratorioPayload[]) {
  try {
    const raw = localStorage.getItem(COTIZ_DRAFT_KEY)
    const mapa: Record<string, AddLaboratorioPayload[]> = raw ? JSON.parse(raw) : {}
    mapa[String(visitaId)] = items.filter((x) => x.cantidad > 0)
    localStorage.setItem(COTIZ_DRAFT_KEY, JSON.stringify(mapa))
  } catch {
    /* ignore */
  }
}

export function leerCotizacionLocal(visitaId: number): AddLaboratorioPayload[] {
  try {
    const raw = localStorage.getItem(COTIZ_DRAFT_KEY)
    if (!raw) return []
    const mapa = JSON.parse(raw) as Record<string, AddLaboratorioPayload[]>
    const arr = mapa?.[String(visitaId)]
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function limpiarCotizacionLocal(visitaId: number) {
  try {
    const raw = localStorage.getItem(COTIZ_DRAFT_KEY)
    if (!raw) return
    const mapa = JSON.parse(raw) as Record<string, AddLaboratorioPayload[]>
    delete mapa[String(visitaId)]
    localStorage.setItem(COTIZ_DRAFT_KEY, JSON.stringify(mapa))
  } catch {
    /* ignore */
  }
}

export function leerOutbox(): OutboxVisitaItem[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? (arr as OutboxVisitaItem[]) : []
  } catch {
    return []
  }
}

export function estaEnOutbox(visitaId: number): boolean {
  return leerOutbox().some((x) => x.visitaId === visitaId)
}

function escribirOutbox(items: OutboxVisitaItem[]): boolean {
  try {
    if (items.length === 0) {
      localStorage.removeItem(OUTBOX_KEY)
    } else {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(items))
    }
    emitirCambio()
    return true
  } catch {
    // Si la cuota del dispositivo está llena, liberar cachés regenerables y reintentar
    try {
      localStorage.removeItem(PRECIOS_KEY)
      localStorage.removeItem(COTIZ_DRAFT_KEY)
      if (items.length === 0) {
        localStorage.removeItem(OUTBOX_KEY)
      } else {
        localStorage.setItem(OUTBOX_KEY, JSON.stringify(items))
      }
      emitirCambio()
      return true
    } catch {
      return false
    }
  }
}

export function encolarVisitaCompletada(item: OutboxVisitaItem): boolean {
  const actual = leerOutbox().filter((x) => x.visitaId !== item.visitaId)
  actual.push(item)
  if (!escribirOutbox(actual)) {
    return false
  }
  limpiarCotizacionLocal(item.visitaId)

  // Marcar también dentro del pack local para reflejarla como completada de inmediato
  const pack = leerPackSemanal()
  if (pack) {
    pack.visitas = pack.visitas.map((v) =>
      v.id === item.visitaId
        ? {
            ...v,
            registrada: true,
            estado: 'realizada',
            fecha_visita: item.registrarPayload.fecha_visita,
          }
        : v,
    )
    try {
      localStorage.setItem(PACK_KEY, JSON.stringify(pack))
    } catch {
      /* ignore */
    }
  }
  return true
}

/** Aplica sobre una lista de visitas el estado de las que están en cola pendiente de subir. */
export function aplicarOutboxSobreVisitas(visitas: VisitaResuelta[]): VisitaResuelta[] {
  const cola = leerOutbox()
  if (cola.length === 0) return visitas
  const porId = new Map(cola.map((c) => [c.visitaId, c]))
  return visitas.map((v) => {
    const enCola = porId.get(v.id)
    if (!enCola) return v
    return {
      ...v,
      registrada: true,
      estado: 'realizada',
      fecha_visita: enCola.registrarPayload.fecha_visita,
      pendienteSync: true,
    }
  })
}

/**
 * Exporta la firma del canvas reduciendo dimensiones excesivas de pantallas Retina
 * (~6-9 KB por firma en vez de 60+ KB) para cuidar el caché del dispositivo.
 */
export function exportarFirmaCompacta(canvas: HTMLCanvasElement | null): string {
  if (!canvas) return ''
  try {
    const maxW = 460
    if (canvas.width <= maxW) {
      return canvas.toDataURL('image/png')
    }
    const scale = maxW / canvas.width
    const off = document.createElement('canvas')
    off.width = Math.round(canvas.width * scale)
    off.height = Math.round(canvas.height * scale)
    const ctx = off.getContext('2d')
    if (!ctx) return canvas.toDataURL('image/png')
    ctx.drawImage(canvas, 0, 0, off.width, off.height)
    return off.toDataURL('image/png')
  } catch {
    return canvas.toDataURL('image/png')
  }
}

/* ---------- 4. Sincronizador Automático al Reconectar ---------- */

let syncEnCurso: Promise<{ sincronizadas: number; pendientes: number }> | null = null

export function sincronizarVisitasPendientes(): Promise<{
  sincronizadas: number
  pendientes: number
}> {
  if (syncEnCurso) return syncEnCurso

  syncEnCurso = (async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { sincronizadas: 0, pendientes: leerOutbox().length }
    }
    if (!storage.getToken()) {
      return { sincronizadas: 0, pendientes: leerOutbox().length }
    }

    const cola = leerOutbox()
    if (cola.length === 0) {
      return { sincronizadas: 0, pendientes: 0 }
    }

    const currentUser = storage.getUser() as { persona_id?: number } | null
    const currentPersonaId =
      typeof currentUser?.persona_id === 'number' ? currentUser.persona_id : null

    let sincronizadas = 0
    const restantes: OutboxVisitaItem[] = []

    for (let i = 0; i < cola.length; i++) {
      const item = cola[i]
      // Aislamiento entre cuentas: si otro visitador inició sesión en el mismo
      // dispositivo, conservar la visita en cola hasta que vuelva su dueño.
      if (
        item.personaId != null &&
        currentPersonaId != null &&
        item.personaId !== currentPersonaId
      ) {
        restantes.push(item)
        continue
      }
      try {
        // Guard de idempotencia: verificar si ya quedó registrada en un intento previo
        const remota = await visitaService.getById(item.visitaId).catch((err) => {
          if (esErrorDeRed(err)) throw err
          return null
        })

        if (remota && (remota.registrada || remota.estado === 'realizada')) {
          sincronizadas++
          continue
        }

        if (item.laboratorios.length > 0) {
          await visitaService.addLaboratorios(item.visitaId, item.laboratorios)
        }

        await visitaService.registrar(item.visitaId, item.registrarPayload)
        sincronizadas++
      } catch (err) {
        if (esErrorDeRed(err)) {
          // Seguimos sin red real: conservar este y los siguientes intactos
          restantes.push(...cola.slice(i))
          break
        }
        // Si la visita fue borrada en el servidor (404), descartarla para no bloquear la cola
        if (err instanceof ApiError && err.status === 404) {
          continue
        }
        restantes.push(item)
      }
    }

    escribirOutbox(restantes)

    if (sincronizadas > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(EVENTO_OFFLINE_SYNCED, {
          detail: { sincronizadas, pendientes: restantes.length },
        }),
      )
    }

    return { sincronizadas, pendientes: restantes.length }
  })().finally(() => {
    syncEnCurso = null
  })

  return syncEnCurso
}
