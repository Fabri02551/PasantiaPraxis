import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { SidebarMenu, type VisitadorView } from '../../components/SidebarMenu/SidebarMenu'
import { authService } from '../../../auth/services/auth.service'
import { medicoService, type MedicoBE } from '../../../core/services/medico.service'
import { especialidadService } from '../../../core/services/especialidad.service'
import { visitaService, type BulkVisitaItemPayload } from '../../../core/services/visita.service'
import { normalizeUbicaciones, type UbicacionMedico } from '../../../core/utils/medicoDireccion'
import { UbicacionMapa } from '../../../core/components/UbicacionMapa/UbicacionMapa'
import { Toast } from '../../../core/components/Toast/Toast'
import '../../../admin/views/Visitadores/Visitadores.css'
import './PlanificadorAnual.css'

export type SemanaIdx = 1 | 2 | 3 | 4
export type DiaIdx = 1 | 2 | 3 | 4 | 5
export type Turno = 'AM' | 'PM'

interface MedicoCarteraItem {
  personaId: number
  nombreCompleto: string
  matricula: string
  codigo: string
  especialidad: string
  ubicaciones: UbicacionMedico[]
  searchText: string
}

const SEMANAS: SemanaIdx[] = [1, 2, 3, 4]
const DIAS: { id: DiaIdx; nombre: string; corto: string }[] = [
  { id: 1, nombre: 'Lunes', corto: 'Lun' },
  { id: 2, nombre: 'Martes', corto: 'Mar' },
  { id: 3, nombre: 'Miércoles', corto: 'Mié' },
  { id: 4, nombre: 'Jueves', corto: 'Jue' },
  { id: 5, nombre: 'Viernes', corto: 'Vie' },
]
const TURNOS: Turno[] = ['AM', 'PM']
const FILAS_POR_TURNO = 15

export interface CeldaAsignada {
  medicoId: number
  ubicacionId: string | null
}

type CicloSemanas = Record<SemanaIdx, Record<DiaIdx, Record<Turno, (CeldaAsignada | null)[]>>>

interface DiaProyectado {
  key: string // YYYY-MM-DD
  fecha: Date
  year: number
  monthIndex: number
  day: number
  diaSemana: DiaIdx
  diaCorto: string
  semanaCiclo: SemanaIdx
  excluido: boolean
  visitasAM: VisitaProyectadaPreview[]
  visitasPM: VisitaProyectadaPreview[]
}

interface VisitaProyectadaPreview {
  turno: Turno
  fila: number // 1..15
  horaLabel: string
  hh: number
  mm: number
  medicoId: number
  medicoNombre: string
  institucionId: number | null
  ubicacionId: string | null
  destinoDireccion: string | null
  destinoLatitud: number | null
  destinoLongitud: number | null
}

const crearCicloVacio = (): CicloSemanas => {
  const ciclo = {} as CicloSemanas
  for (const s of SEMANAS) {
    ciclo[s] = {} as Record<DiaIdx, Record<Turno, (CeldaAsignada | null)[]>>
    for (const d of DIAS) {
      ciclo[s][d.id] = {
        AM: Array.from({ length: FILAS_POR_TURNO }, () => null),
        PM: Array.from({ length: FILAS_POR_TURNO }, () => null),
      }
    }
  }
  return ciclo
}

const clonarBloqueSemana = (
  origen: Record<DiaIdx, Record<Turno, (CeldaAsignada | null)[]>>,
): Record<DiaIdx, Record<Turno, (CeldaAsignada | null)[]>> => {
  const copia = {} as Record<DiaIdx, Record<Turno, (CeldaAsignada | null)[]>>
  for (const d of DIAS) {
    copia[d.id] = {
      AM: origen[d.id].AM.map((c) => (c ? { ...c } : null)),
      PM: origen[d.id].PM.map((c) => (c ? { ...c } : null)),
    }
  }
  return copia
}

const pad2 = (n: number) => String(n).padStart(2, '0')
const toDateKey = (y: number, mIdx: number, d: number) => `${y}-${pad2(mIdx + 1)}-${pad2(d)}`

/**
 * Hora tentativa escalonada cada 15 min según turno y fila (0..14):
 * - AM: 08:00 a 11:30
 * - PM: 14:00 a 17:30
 */
const horaEscalonada = (turno: Turno, rowIdx: number): { hh: number; mm: number; label: string } => {
  const baseMin = (turno === 'AM' ? 8 : 14) * 60 + rowIdx * 15
  const hh = Math.floor(baseMin / 60)
  const mm = baseMin % 60
  return { hh, mm, label: `${pad2(hh)}:${pad2(mm)}` }
}

const normalizarTexto = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const extraerUbicacionesMedico = (rawDireccion: unknown): UbicacionMedico[] => {
  const base = normalizeUbicaciones(rawDireccion)
  if (base.length === 1 && base[0].direccion.includes('$')) {
    const partes = base[0].direccion
      .split('$')
      .map((p) => p.trim())
      .filter(Boolean)
    if (partes.length > 1) {
      return partes.map((dir, i) => ({
        id: i === 0 ? base[0].id : `${base[0].id}_${i + 1}`,
        direccion: dir,
        detalle: base[0].detalle,
        coords: i === 0 ? base[0].coords : null,
        hospital: base[0].hospital,
        institucion_id: base[0].institucion_id,
      }))
    }
  }
  return base
}

const formatearSnapshotDireccion = (u: UbicacionMedico | null | undefined): string | null => {
  if (!u) return null
  const partes: string[] = []
  if (u.hospital && u.hospital.trim() && u.hospital.trim() !== u.direccion.trim()) {
    partes.push(u.hospital.trim())
  }
  if (u.direccion && u.direccion.trim()) {
    partes.push(u.direccion.trim())
  }
  if (u.detalle && u.detalle.trim()) {
    partes.push(u.detalle.trim())
  }
  const joined = partes.join(' — ').trim()
  return joined || null
}

const STORAGE_PREFIX = 'praxis_planificador_anual_v2_'

interface DraftGuardado {
  ciclo: CicloSemanas
  diasExcluidos: string[]
}

const leerDraft = (visitadorId: number): DraftGuardado | null => {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${visitadorId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DraftGuardado>
    if (!parsed || typeof parsed !== 'object' || !parsed.ciclo) return null
    const base = crearCicloVacio()
    for (const s of SEMANAS) {
      for (const d of DIAS) {
        for (const t of TURNOS) {
          const arr = parsed.ciclo?.[s]?.[d.id]?.[t]
          if (Array.isArray(arr)) {
            base[s][d.id][t] = Array.from({ length: FILAS_POR_TURNO }, (_, idx) => {
              const item = arr[idx]
              if (!item || typeof item.medicoId !== 'number') return null
              return {
                medicoId: item.medicoId,
                ubicacionId: typeof item.ubicacionId === 'string' ? item.ubicacionId : null,
              }
            })
          }
        }
      }
    }
    return {
      ciclo: base,
      diasExcluidos: Array.isArray(parsed.diasExcluidos)
        ? parsed.diasExcluidos.filter((x): x is string => typeof x === 'string')
        : [],
    }
  } catch {
    return null
  }
}

interface Props {
  currentView: VisitadorView
  onNavigate: (v: VisitadorView) => void
  onLogout: () => void
}

export const PlanificadorAnualVisitadorView: React.FC<Props> = ({
  currentView,
  onNavigate,
  onLogout,
}) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [visitadorId, setVisitadorId] = useState<number | null>(null)
  const [visitadorNombre, setVisitadorNombre] = useState<string>('Cargando…')
  const [carteraMedicos, setCarteraMedicos] = useState<MedicoCarteraItem[]>([])

  const [loadingCartera, setLoadingCartera] = useState(true)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const [semanaActiva, setSemanaActiva] = useState<SemanaIdx>(1)
  const [diaMovilActivo, setDiaMovilActivo] = useState<DiaIdx>(1)
  const [mostrarTodasMovil, setMostrarTodasMovil] = useState<Record<Turno, boolean>>({
    AM: false,
    PM: false,
  })
  const [clonarDestino, setClonarDestino] = useState<'1' | '2' | '3' | '4' | 'todas'>('2')
  const [ciclo, setCiclo] = useState<CicloSemanas>(() => crearCicloVacio())
  const [diasExcluidos, setDiasExcluidos] = useState<Set<string>>(() => new Set())
  const [diaExpandido, setDiaExpandido] = useState<string | null>(null)

  // Autocomplete cell picker
  const [activeCell, setActiveCell] = useState<{
    dia: DiaIdx
    turno: Turno
    rowIdx: number
    mobileModal?: boolean
  } | null>(null)
  const [cellQuery, setCellQuery] = useState('')
  const pickerInputRef = useRef<HTMLInputElement | null>(null)
  const mobilePickerInputRef = useRef<HTMLInputElement | null>(null)

  // Drag & drop state
  const [dragSource, setDragSource] = useState<{
    dia: DiaIdx
    turno: Turno
    rowIdx: number
  } | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)

  // Modals
  const [showConfirmModal, setShowConfirmModal] = useState(false)
  const [reemplazarPendientes, setReemplazarPendientes] = useState(false)
  const [previewMapa, setPreviewMapa] = useState<{
    medicoNombre: string
    direccionTexto: string
    coords: [number, number] | null
  } | null>(null)

  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)
  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4200)
  }, [])

  // Load current logged-in visitador + assigned doctors
  useEffect(() => {
    let cancelled = false
    setLoadingCartera(true)

    Promise.all([authService.getMe(), especialidadService.list().catch(() => [])])
      .then(async ([me, espList]) => {
        if (cancelled) return
        const myId = me.persona_id ?? null
        setVisitadorId(myId)
        const nom = [me.nombre, me.primer_apellido, me.segundo_apellido]
          .filter(Boolean)
          .join(' ')
          .trim()
        setVisitadorNombre(nom || me.email || 'Visitador')

        if (!myId) {
          setCarteraMedicos([])
          return
        }

        const draft = leerDraft(myId)
        if (draft) {
          setCiclo(draft.ciclo)
          setDiasExcluidos(new Set(draft.diasExcluidos))
        }

        const espMap: Record<number, string> = {}
        if (Array.isArray(espList)) {
          espList.forEach((e) => {
            espMap[e.id] = e.nombre
          })
        }

        const raw: MedicoBE[] = await medicoService.listByVisitador(myId)
        if (cancelled) return
        const items: MedicoCarteraItem[] = (Array.isArray(raw) ? raw : []).map((m) => {
          const nombreCompleto =
            [m.nombre, m.primer_apellido, m.segundo_apellido].filter(Boolean).join(' ').trim() ||
            `Médico ${m.matricula || m.persona_id}`
          const matricula = m.matricula || ''
          const codigo = m.codigo || ''
          const especialidad = m.especialidad || espMap[m.especialidad_id] || 'General'
          const ubicaciones = extraerUbicacionesMedico(m.direccion)
          const dirTxt = ubicaciones.map((u) => `${u.hospital || ''} ${u.direccion}`).join(' ')
          return {
            personaId: m.persona_id,
            nombreCompleto,
            matricula,
            codigo,
            especialidad,
            ubicaciones,
            searchText: normalizarTexto(
              `${nombreCompleto} ${matricula} ${codigo} ${especialidad} ${dirTxt}`,
            ),
          }
        })
        items.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, 'es'))
        setCarteraMedicos(items)
      })
      .catch((err) => {
        console.warn('[PlanificadorAnual] Error cargando cartera', err)
        if (!cancelled) {
          showToast('No se pudo cargar tu cartera de médicos', 'error')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCartera(false)
      })

    return () => {
      cancelled = true
    }
  }, [showToast])

  // Save draft in localStorage
  useEffect(() => {
    if (visitadorId == null) return
    try {
      const payload: DraftGuardado = {
        ciclo,
        diasExcluidos: Array.from(diasExcluidos),
      }
      localStorage.setItem(`${STORAGE_PREFIX}${visitadorId}`, JSON.stringify(payload))
    } catch {
      /* ignore quota errors */
    }
  }, [visitadorId, ciclo, diasExcluidos])

  useEffect(() => {
    if (clonarDestino !== 'todas' && Number(clonarDestino) === semanaActiva) {
      const otra = SEMANAS.find((s) => s !== semanaActiva) ?? 2
      setClonarDestino(String(otra) as '1' | '2' | '3' | '4')
    }
  }, [semanaActiva, clonarDestino])

  useEffect(() => {
    if (activeCell) {
      setTimeout(() => {
        if (activeCell.mobileModal) {
          mobilePickerInputRef.current?.focus()
        } else {
          pickerInputRef.current?.focus()
        }
      }, 25)
    }
  }, [activeCell])

  const medicosMap = useMemo(() => {
    const m = new Map<number, MedicoCarteraItem>()
    for (const item of carteraMedicos) m.set(item.personaId, item)
    return m
  }, [carteraMedicos])

  const medicosFiltradosPicker = useMemo(() => {
    const q = normalizarTexto(cellQuery)
    if (!q) return carteraMedicos.slice(0, 60)
    return carteraMedicos.filter((m) => m.searchText.includes(q)).slice(0, 60)
  }, [carteraMedicos, cellQuery])

  // Cell actions
  const asignarMedicoEnCelda = (
    semana: SemanaIdx,
    dia: DiaIdx,
    turno: Turno,
    rowIdx: number,
    medico: MedicoCarteraItem,
  ) => {
    const primeraUbi =
      medico.ubicaciones.find((u) => u.coords) ?? medico.ubicaciones[0] ?? null
    setCiclo((prev) => {
      const next = { ...prev, [semana]: clonarBloqueSemana(prev[semana]) }
      next[semana][dia][turno][rowIdx] = {
        medicoId: medico.personaId,
        ubicacionId: primeraUbi?.id ?? null,
      }
      return next
    })
    setActiveCell(null)
    setCellQuery('')
  }

  const cambiarUbicacionCelda = (
    semana: SemanaIdx,
    dia: DiaIdx,
    turno: Turno,
    rowIdx: number,
    ubicacionId: string,
  ) => {
    setCiclo((prev) => {
      const actual = prev[semana][dia][turno][rowIdx]
      if (!actual) return prev
      const next = { ...prev, [semana]: clonarBloqueSemana(prev[semana]) }
      next[semana][dia][turno][rowIdx] = {
        ...actual,
        ubicacionId,
      }
      return next
    })
  }

  const limpiarCelda = (semana: SemanaIdx, dia: DiaIdx, turno: Turno, rowIdx: number) => {
    setCiclo((prev) => {
      const next = { ...prev, [semana]: clonarBloqueSemana(prev[semana]) }
      next[semana][dia][turno][rowIdx] = null
      return next
    })
  }

  const moverFila = (
    semana: SemanaIdx,
    dia: DiaIdx,
    turno: Turno,
    fromIdx: number,
    toIdx: number,
  ) => {
    if (toIdx < 0 || toIdx >= FILAS_POR_TURNO || fromIdx === toIdx) return
    setCiclo((prev) => {
      const next = { ...prev, [semana]: clonarBloqueSemana(prev[semana]) }
      const rows = next[semana][dia][turno]
      const temp = rows[fromIdx]
      rows[fromIdx] = rows[toIdx]
      rows[toIdx] = temp
      return next
    })
  }

  const moverCeldaDrag = (
    semana: SemanaIdx,
    from: { dia: DiaIdx; turno: Turno; rowIdx: number },
    to: { dia: DiaIdx; turno: Turno; rowIdx: number },
  ) => {
    if (from.dia === to.dia && from.turno === to.turno && from.rowIdx === to.rowIdx) return
    setCiclo((prev) => {
      const next = { ...prev, [semana]: clonarBloqueSemana(prev[semana]) }
      const origenVal = next[semana][from.dia][from.turno][from.rowIdx]
      const destinoVal = next[semana][to.dia][to.turno][to.rowIdx]
      next[semana][to.dia][to.turno][to.rowIdx] = origenVal
      next[semana][from.dia][from.turno][from.rowIdx] = destinoVal
      return next
    })
  }

  const handleClonarSemana = () => {
    setCiclo((prev) => {
      const next = { ...prev }
      if (clonarDestino === 'todas') {
        for (const s of SEMANAS) {
          if (s !== semanaActiva) {
            next[s] = clonarBloqueSemana(prev[semanaActiva])
          }
        }
      } else {
        const dest = Number(clonarDestino) as SemanaIdx
        if (dest !== semanaActiva) {
          next[dest] = clonarBloqueSemana(prev[semanaActiva])
        }
      }
      return next
    })
    const etiqueta =
      clonarDestino === 'todas' ? 'las demás semanas' : `Semana ${clonarDestino}`
    showToast(`Semana ${semanaActiva} clonada hacia ${etiqueta}`, 'success')
  }

  const handleLimpiarTodo = () => {
    setCiclo(crearCicloVacio())
    setDiasExcluidos(new Set())
    setActiveCell(null)
    showToast('Grilla de las 4 semanas vaciada', 'info')
  }

  const conteoPorSemana = useMemo(() => {
    const res: Record<SemanaIdx, number> = { 1: 0, 2: 0, 3: 0, 4: 0 }
    for (const s of SEMANAS) {
      let c = 0
      for (const d of DIAS) {
        for (const t of TURNOS) {
          for (const cell of ciclo[s][d.id][t]) {
            if (cell && medicosMap.has(cell.medicoId)) c++
          }
        }
      }
      res[s] = c
    }
    return res
  }, [ciclo, medicosMap])

  const totalCeldasCiclo =
    conteoPorSemana[1] + conteoPorSemana[2] + conteoPorSemana[3] + conteoPorSemana[4]

  // Proyección automática desde HOY hasta el 31 de diciembre del año en curso
  const rangoProyeccion = useMemo(() => {
    const ahora = new Date()
    const anio = ahora.getFullYear()
    const hoy = new Date(anio, ahora.getMonth(), ahora.getDate())
    const finAnio = new Date(anio, 11, 31)
    return { anio, hoy, finAnio }
  }, [])

  const diasProyectados = useMemo<DiaProyectado[]>(() => {
    const { hoy, finAnio } = rangoProyeccion
    if (hoy > finAnio) return []

    const toEpochDay = (y: number, mIdx: number, d: number) =>
      Math.floor(Date.UTC(y, mIdx, d, 12, 0, 0) / 86_400_000)

    let primerHabil: Date | null = null
    for (
      let cursor = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
      cursor <= finAnio;
      cursor.setDate(cursor.getDate() + 1)
    ) {
      const dow = cursor.getDay()
      if (dow >= 1 && dow <= 5) {
        primerHabil = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())
        break
      }
    }
    if (!primerHabil) return []

    const lunesBaseEpoch =
      toEpochDay(primerHabil.getFullYear(), primerHabil.getMonth(), primerHabil.getDate()) -
      (primerHabil.getDay() - 1)

    const resultado: DiaProyectado[] = []
    for (
      let cursor = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
      cursor <= finAnio;
      cursor.setDate(cursor.getDate() + 1)
    ) {
      const dow = cursor.getDay()
      if (dow < 1 || dow > 5) continue

      const y = cursor.getFullYear()
      const mIdx = cursor.getMonth()
      const d = cursor.getDate()
      const diaSemana = dow as DiaIdx
      const epoch = toEpochDay(y, mIdx, d)
      const lunesActualEpoch = epoch - (dow - 1)
      const semanasTranscurridas = Math.floor((lunesActualEpoch - lunesBaseEpoch) / 7)
      const semanaCiclo = ((((semanasTranscurridas % 4) + 4) % 4) + 1) as SemanaIdx
      const key = toDateKey(y, mIdx, d)
      const excluido = diasExcluidos.has(key)

      const resolverTurno = (turno: Turno): VisitaProyectadaPreview[] => {
        const celdas = ciclo[semanaCiclo][diaSemana][turno]
        const lista: VisitaProyectadaPreview[] = []
        celdas.forEach((cell, rowIdx) => {
          if (!cell) return
          const med = medicosMap.get(cell.medicoId)
          if (!med) return
          const ubi =
            (cell.ubicacionId
              ? med.ubicaciones.find((u) => u.id === cell.ubicacionId)
              : med.ubicaciones[0]) ??
            med.ubicaciones[0] ??
            null
          const { hh, mm, label } = horaEscalonada(turno, rowIdx)
          lista.push({
            turno,
            fila: rowIdx + 1,
            horaLabel: label,
            hh,
            mm,
            medicoId: med.personaId,
            medicoNombre: med.nombreCompleto,
            institucionId: ubi?.institucion_id && ubi.institucion_id > 0 ? ubi.institucion_id : null,
            ubicacionId: ubi?.id ?? null,
            destinoDireccion: formatearSnapshotDireccion(ubi),
            destinoLatitud: ubi?.coords ? ubi.coords[0] : null,
            destinoLongitud: ubi?.coords ? ubi.coords[1] : null,
          })
        })
        return lista
      }

      const diaMeta = DIAS.find((x) => x.id === diaSemana)!
      resultado.push({
        key,
        fecha: new Date(y, mIdx, d),
        year: y,
        monthIndex: mIdx,
        day: d,
        diaSemana,
        diaCorto: diaMeta.corto,
        semanaCiclo,
        excluido,
        visitasAM: resolverTurno('AM'),
        visitasPM: resolverTurno('PM'),
      })
    }
    return resultado
  }, [rangoProyeccion, ciclo, diasExcluidos, medicosMap])

  const mesesProyectados = useMemo(() => {
    const grupos: { key: string; titulo: string; dias: DiaProyectado[] }[] = []
    for (const d of diasProyectados) {
      const mKey = `${d.year}-${pad2(d.monthIndex + 1)}`
      let grp = grupos.find((g) => g.key === mKey)
      if (!grp) {
        const titulo = new Date(d.year, d.monthIndex, 1).toLocaleDateString('es-BO', {
          month: 'long',
          year: 'numeric',
        })
        grp = { key: mKey, titulo, dias: [] }
        grupos.push(grp)
      }
      grp.dias.push(d)
    }
    return grupos
  }, [diasProyectados])

  const resumenProyeccion = useMemo(() => {
    let diasActivos = 0
    let diasInactivos = 0
    let visitasTotalesActivas = 0
    for (const d of diasProyectados) {
      if (d.excluido) {
        diasInactivos++
      } else {
        diasActivos++
        visitasTotalesActivas += d.visitasAM.length + d.visitasPM.length
      }
    }
    return {
      totalDiasHabiles: diasProyectados.length,
      diasActivos,
      diasInactivos,
      visitasTotalesActivas,
    }
  }, [diasProyectados])

  const toggleDiaExcluido = (dateKey: string) => {
    setDiasExcluidos((prev) => {
      const next = new Set(prev)
      if (next.has(dateKey)) next.delete(dateKey)
      else next.add(dateKey)
      return next
    })
  }

  const handleConfirmarGuardado = async () => {
    if (visitadorId == null || savingRef.current) return
    const items: BulkVisitaItemPayload[] = []

    for (const d of diasProyectados) {
      if (d.excluido) continue
      const todasDelDia = [...d.visitasAM, ...d.visitasPM]
      for (const v of todasDelDia) {
        const dt = new Date(d.year, d.monthIndex, d.day, v.hh, v.mm, 0, 0)
        items.push({
          id_medico: v.medicoId,
          institucion_id: v.institucionId,
          fecha_visita_tentativa: dt.toISOString(),
          ubicacion_destino_id: v.ubicacionId,
          destino_direccion: v.destinoDireccion,
          destino_latitud: v.destinoLatitud,
          destino_longitud: v.destinoLongitud,
        })
      }
    }

    if (items.length === 0) {
      showToast('No hay visitas activas para guardar en el rango proyectado', 'error')
      setShowConfirmModal(false)
      return
    }

    const desdeISO = new Date(
      rangoProyeccion.hoy.getFullYear(),
      rangoProyeccion.hoy.getMonth(),
      rangoProyeccion.hoy.getDate(),
      0,
      0,
      0,
      0,
    ).toISOString()
    const hastaISO = new Date(rangoProyeccion.anio, 11, 31, 23, 59, 59, 999).toISOString()

    savingRef.current = true
    setSaving(true)
    try {
      const res = await visitaService.crearBulk({
        id_visitador: visitadorId,
        reemplazar_pendientes: reemplazarPendientes,
        fecha_desde: desdeISO,
        fecha_hasta: hastaISO,
        visitas: items,
      })
      setShowConfirmModal(false)
      showToast(
        `Planificación guardada: ${res.insertadas} visitas insertadas${res.eliminadas > 0 ? ` (${res.eliminadas} pendientes previas reemplazadas)` : ''}`,
        'success',
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al guardar la planificación'
      showToast(`No se pudo guardar: ${msg}`, 'error')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const renderBloqueTurno = (turno: Turno) => {
    const tituloTurno =
      turno === 'AM'
        ? '☀️ Turno Mañana (AM) — Filas 1 a 15 · Ruta 08:00 a 11:30'
        : '🌤️ Turno Tarde (PM) — Filas 1 a 15 · Ruta 14:00 a 17:30'

    return (
      <>
        <tr className={`pa-shift-banner pa-shift-banner--${turno.toLowerCase()}`}>
          <td colSpan={6}>{tituloTurno}</td>
        </tr>
        {Array.from({ length: FILAS_POR_TURNO }, (_, rowIdx) => {
          const { label: timeLabel } = horaEscalonada(turno, rowIdx)
          return (
            <tr key={`${turno}-${rowIdx}`}>
              <td className="pa-row-num-cell">
                <span className="pa-row-idx">#{rowIdx + 1}</span>
                <span className="pa-row-time">{timeLabel}</span>
              </td>
              {DIAS.map((dia) => {
                const cell = ciclo[semanaActiva][dia.id][turno][rowIdx]
                const med = cell ? medicosMap.get(cell.medicoId) ?? null : null
                const isEditingCell =
                  !activeCell?.mobileModal &&
                  activeCell?.dia === dia.id &&
                  activeCell?.turno === turno &&
                  activeCell?.rowIdx === rowIdx
                const cellDropKey = `${dia.id}-${turno}-${rowIdx}`
                const ubiSeleccionada =
                  med && cell
                    ? (cell.ubicacionId
                        ? med.ubicaciones.find((u) => u.id === cell.ubicacionId)
                        : med.ubicaciones[0]) ??
                      med.ubicaciones[0] ??
                      null
                    : null

                return (
                  <td
                    key={dia.id}
                    className={`pa-grid-td ${dragOverKey === cellDropKey ? 'drag-over' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault()
                      if (dragOverKey !== cellDropKey) setDragOverKey(cellDropKey)
                    }}
                    onDragLeave={() => {
                      if (dragOverKey === cellDropKey) setDragOverKey(null)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOverKey(null)
                      if (dragSource) {
                        moverCeldaDrag(semanaActiva, dragSource, {
                          dia: dia.id,
                          turno,
                          rowIdx,
                        })
                        setDragSource(null)
                      }
                    }}
                  >
                    {isEditingCell ? (
                      <div className="pa-picker-popover">
                        <input
                          ref={pickerInputRef}
                          type="text"
                          className="pa-picker-input"
                          placeholder="Buscar médico, matrícula, dirección..."
                          value={cellQuery}
                          onChange={(e) => setCellQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setActiveCell(null)
                              setCellQuery('')
                            } else if (e.key === 'Enter' && medicosFiltradosPicker.length > 0) {
                              e.preventDefault()
                              asignarMedicoEnCelda(
                                semanaActiva,
                                dia.id,
                                turno,
                                rowIdx,
                                medicosFiltradosPicker[0],
                              )
                            }
                          }}
                        />
                        {medicosFiltradosPicker.length === 0 ? (
                          <div className="pa-picker-empty">
                            {carteraMedicos.length === 0
                              ? 'No tienes médicos asignados en tu cartera'
                              : 'Sin coincidencias'}
                          </div>
                        ) : (
                          <ul className="pa-picker-list">
                            {medicosFiltradosPicker.map((m) => {
                              const dirResumen =
                                m.ubicaciones[0]?.hospital ||
                                m.ubicaciones[0]?.direccion ||
                                'Sin dirección'
                              return (
                                <li key={m.personaId}>
                                  <button
                                    type="button"
                                    className="pa-picker-option"
                                    onClick={() =>
                                      asignarMedicoEnCelda(semanaActiva, dia.id, turno, rowIdx, m)
                                    }
                                  >
                                    <span className="pa-picker-opt-name">{m.nombreCompleto}</span>
                                    <span className="pa-picker-opt-meta">
                                      {m.especialidad} · {dirResumen}
                                    </span>
                                  </button>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                        <button
                          type="button"
                          className="pa-picker-cancel"
                          onClick={() => {
                            setActiveCell(null)
                            setCellQuery('')
                          }}
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : med && cell ? (
                      <div
                        className={`pa-cell-filled ${turno === 'PM' ? 'pm' : ''}`}
                        draggable
                        onDragStart={() => setDragSource({ dia: dia.id, turno, rowIdx })}
                        onDragEnd={() => {
                          setDragSource(null)
                          setDragOverKey(null)
                        }}
                        title="Arrastra para reordenar o mover de casilla"
                      >
                        <div className="pa-cell-top">
                          <button
                            type="button"
                            className="pa-cell-medico-btn"
                            onClick={() => {
                              setActiveCell({ dia: dia.id, turno, rowIdx })
                              setCellQuery('')
                            }}
                            title={`${med.nombreCompleto} (${med.especialidad}) — clic para cambiar médico`}
                          >
                            <span className="pa-cell-medico-name">{med.nombreCompleto}</span>
                            <span className="pa-cell-medico-esp">{med.especialidad}</span>
                          </button>
                          <div className="pa-cell-tools">
                            <button
                              type="button"
                              className="pa-mini-btn"
                              disabled={rowIdx === 0}
                              onClick={() =>
                                moverFila(semanaActiva, dia.id, turno, rowIdx, rowIdx - 1)
                              }
                              title="Subir fila"
                              aria-label="Subir fila"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="pa-mini-btn"
                              disabled={rowIdx === FILAS_POR_TURNO - 1}
                              onClick={() =>
                                moverFila(semanaActiva, dia.id, turno, rowIdx, rowIdx + 1)
                              }
                              title="Bajar fila"
                              aria-label="Bajar fila"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="pa-mini-btn pa-mini-btn--del"
                              onClick={() => limpiarCelda(semanaActiva, dia.id, turno, rowIdx)}
                              title="Quitar médico de esta fila"
                              aria-label="Quitar médico"
                            >
                              ×
                            </button>
                          </div>
                        </div>

                        <div className="pa-cell-addr-row">
                          {med.ubicaciones.length > 0 ? (
                            <>
                              <select
                                className="pa-cell-addr-select"
                                value={ubiSeleccionada?.id ?? med.ubicaciones[0].id}
                                onChange={(e) =>
                                  cambiarUbicacionCelda(
                                    semanaActiva,
                                    dia.id,
                                    turno,
                                    rowIdx,
                                    e.target.value,
                                  )
                                }
                                title="Dirección del médico que se guardará para la visita y el mapa"
                              >
                                {med.ubicaciones.map((u, uIdx) => {
                                  const txt =
                                    formatearSnapshotDireccion(u) || `Dirección ${uIdx + 1}`
                                  const pinPrefix = u.coords ? '📍 ' : ''
                                  return (
                                    <option key={u.id} value={u.id}>
                                      {pinPrefix}
                                      {med.ubicaciones.length > 1 ? `Dir ${uIdx + 1}: ` : ''}
                                      {txt}
                                    </option>
                                  )
                                })}
                              </select>
                              <button
                                type="button"
                                className={`pa-map-btn ${ubiSeleccionada?.coords ? 'has-pin' : ''}`}
                                onClick={() =>
                                  setPreviewMapa({
                                    medicoNombre: med.nombreCompleto,
                                    direccionTexto:
                                      formatearSnapshotDireccion(ubiSeleccionada) ||
                                      'Sin dirección registrada',
                                    coords: ubiSeleccionada?.coords ?? null,
                                  })
                                }
                                title={
                                  ubiSeleccionada?.coords
                                    ? `Ver pin en el mapa (${ubiSeleccionada.coords[0].toFixed(5)}, ${ubiSeleccionada.coords[1].toFixed(5)})`
                                    : 'Esta dirección aún no tiene pin en el mapa (puedes asignarlo editando al médico en Cartera)'
                                }
                              >
                                {ubiSeleccionada?.coords ? '📍' : '🗺️'}
                              </button>
                            </>
                          ) : (
                            <span
                              className="pa-cell-addr-single"
                              title="Sin dirección registrada en este médico"
                            >
                              Sin dirección registrada
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="pa-cell-empty"
                        disabled={carteraMedicos.length === 0}
                        onClick={() => {
                          setActiveCell({ dia: dia.id, turno, rowIdx })
                          setCellQuery('')
                        }}
                      >
                        + Asignar médico
                      </button>
                    )}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </>
    )
  }

  return (
    <div className="pa-visitador-page">
      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}

      <header className="pa-visitador-header">
        <button className="icon-btn" aria-label="Menú" onClick={() => setMenuOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <h1 className="header-title">Planificador Anual</h1>
        <button
          className="icon-btn notification-btn"
          aria-label="Notificaciones"
          onClick={() => onNavigate('notificaciones')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        </button>
      </header>

      <SidebarMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onNavigate={onNavigate}
        currentView={currentView}
        onLogout={onLogout}
      />

      <div className="pa-visitador-body">
        <div className="visitadores-section-tabs" role="tablist" aria-label="Modo de planificador">
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="visitadores-section-tab"
            onClick={() => onNavigate('planificador')}
          >
            Planificador Individual
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={true}
            className="visitadores-section-tab active"
          >
            Planificador Anual
          </button>
        </div>

        {/* Tarjeta superior: Visitador + KPIs + Importar/Plantilla Excel + Guardar */}
        <section className="pa-top-card">
          <div className="pa-top-row">
            <div className="pa-visitador-selector">
              <span className="pa-label">Tu Cartera de Visitador</span>
              <div className="pa-own-visitador-badge">
                <span>👤 {visitadorNombre}</span>
              </div>
            </div>

            <div className="pa-kpis">
              <div className="pa-kpi">
                <span className="pa-kpi-val">
                  {loadingCartera ? '…' : carteraMedicos.length}
                </span>
                <span className="pa-kpi-lbl">Médicos en cartera</span>
              </div>
              <div className="pa-kpi">
                <span className="pa-kpi-val">{totalCeldasCiclo}</span>
                <span className="pa-kpi-lbl">Celdas en ciclo (4 sem.)</span>
              </div>
              <div className="pa-kpi pa-kpi--teal">
                <span className="pa-kpi-val">
                  {resumenProyeccion.diasActivos} / {resumenProyeccion.totalDiasHabiles}
                </span>
                <span className="pa-kpi-lbl">Días hábiles activos</span>
              </div>
              <div className="pa-kpi pa-kpi--accent">
                <span className="pa-kpi-val">{resumenProyeccion.visitasTotalesActivas}</span>
                <span className="pa-kpi-lbl">
                  Visitas a guardar (hoy → 31/12/{rangoProyeccion.anio})
                </span>
              </div>
            </div>
          </div>

          <div className="pa-top-actions">
            <div className="pa-helper-btns">
              <button
                type="button"
                className="pa-btn pa-btn--danger-soft"
                disabled={totalCeldasCiclo === 0 && diasExcluidos.size === 0}
                onClick={handleLimpiarTodo}
              >
                Vaciar grilla
              </button>
            </div>

            <button
              type="button"
              className="pa-btn pa-btn--primary"
              disabled={saving || resumenProyeccion.visitasTotalesActivas === 0 || visitadorId == null}
              onClick={() => setShowConfirmModal(true)}
            >
              {saving
                ? 'Guardando visitas…'
                : `Confirmar y Guardar (${resumenProyeccion.visitasTotalesActivas} visitas)`}
            </button>
          </div>
        </section>

        {/* Grilla Semanal de Ciclo (Semana 1..4) */}
        <section className="pa-cycle-card">
          <div className="pa-cycle-header">
            <div className="pa-week-tabs" role="tablist" aria-label="Ciclo de 4 semanas">
              {SEMANAS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={semanaActiva === s}
                  className={`pa-week-tab ${semanaActiva === s ? 'active' : ''}`}
                  onClick={() => {
                    setSemanaActiva(s)
                    setActiveCell(null)
                  }}
                >
                  Semana {s}
                  <span className="pa-week-badge">{conteoPorSemana[s]}</span>
                </button>
              ))}
            </div>

            <div className="pa-clone-bar">
              <span className="pa-clone-label">Clonar Semana {semanaActiva} hacia:</span>
              <select
                className="pa-clone-select"
                value={clonarDestino}
                onChange={(e) =>
                  setClonarDestino(e.target.value as '1' | '2' | '3' | '4' | 'todas')
                }
              >
                {SEMANAS.filter((s) => s !== semanaActiva).map((s) => (
                  <option key={s} value={String(s)}>
                    Semana {s}
                  </option>
                ))}
                <option value="todas">Todas las demás semanas</option>
              </select>
              <button type="button" className="pa-btn" onClick={handleClonarSemana}>
                Clonar semana
              </button>
            </div>
          </div>

          <div className="pa-grid-scroll pa-desktop-only">
            <table className="pa-sheet">
              <thead>
                <tr>
                  <th className="pa-col-num">Fila / Hora</th>
                  {DIAS.map((d) => {
                    const amCount = ciclo[semanaActiva][d.id].AM.filter(
                      (c) => c && medicosMap.has(c.medicoId),
                    ).length
                    const pmCount = ciclo[semanaActiva][d.id].PM.filter(
                      (c) => c && medicosMap.has(c.medicoId),
                    ).length
                    return (
                      <th key={d.id} className="pa-col-day">
                        <div className="pa-day-head-inner">
                          <span>{d.nombre}</span>
                          <span className="pa-day-count">
                            {amCount} AM · {pmCount} PM
                          </span>
                        </div>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {renderBloqueTurno('AM')}
                {renderBloqueTurno('PM')}
              </tbody>
            </table>
          </div>

          {/* Vista Móvil Responsiva: Selector de Día (Lun..Vie) + Tarjetas Verticales AM/PM */}
          <div className="pa-mobile-only">
            <div className="pa-mob-day-tabs" role="tablist" aria-label="Días de la semana">
              {DIAS.map((d) => {
                const totalD =
                  ciclo[semanaActiva][d.id].AM.filter((c) => c && medicosMap.has(c.medicoId)).length +
                  ciclo[semanaActiva][d.id].PM.filter((c) => c && medicosMap.has(c.medicoId)).length
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="tab"
                    aria-selected={diaMovilActivo === d.id}
                    className={`pa-mob-day-tab ${diaMovilActivo === d.id ? 'active' : ''}`}
                    onClick={() => setDiaMovilActivo(d.id)}
                  >
                    <span className="pa-mob-day-lbl">{d.corto}</span>
                    <span className="pa-mob-day-cnt">{totalD}</span>
                  </button>
                )
              })}
            </div>

            {TURNOS.map((turno) => {
              const filas = ciclo[semanaActiva][diaMovilActivo][turno]
              const verTodas = mostrarTodasMovil[turno]
              const primeraVaciaIdx = filas.findIndex((c) => c === null)
              const asignadasCount = filas.filter((c) => c && medicosMap.has(c.medicoId)).length

              return (
                <div key={turno} className="pa-mob-shift-block">
                  <div className={`pa-mob-shift-head pa-mob-shift-head--${turno.toLowerCase()}`}>
                    <div>
                      <strong>
                        {turno === 'AM' ? '☀️ Turno Mañana (AM)' : '🌤️ Turno Tarde (PM)'}
                      </strong>
                      <span className="pa-mob-shift-sub">
                        {turno === 'AM' ? '08:00–11:30' : '14:00–17:30'} · {asignadasCount}/15
                      </span>
                    </div>
                    <button
                      type="button"
                      className="pa-mob-slots-toggle"
                      onClick={() =>
                        setMostrarTodasMovil((prev) => ({ ...prev, [turno]: !prev[turno] }))
                      }
                    >
                      {verTodas ? 'Compactar' : 'Ver 15 filas'}
                    </button>
                  </div>

                  <div className="pa-mob-rows">
                    {filas.map((cell, rowIdx) => {
                      const med = cell ? medicosMap.get(cell.medicoId) ?? null : null
                      const { label: timeLabel } = horaEscalonada(turno, rowIdx)

                      if (!med || !cell) {
                        if (!verTodas) return null
                        return (
                          <button
                            key={rowIdx}
                            type="button"
                            className="pa-mob-empty-slot"
                            disabled={carteraMedicos.length === 0}
                            onClick={() => {
                              setActiveCell({
                                dia: diaMovilActivo,
                                turno,
                                rowIdx,
                                mobileModal: true,
                              })
                              setCellQuery('')
                            }}
                          >
                            <span className="pa-mob-slot-tag">
                              #{rowIdx + 1} · {timeLabel}
                            </span>
                            <span>+ Asignar médico</span>
                          </button>
                        )
                      }

                      const ubiSeleccionada =
                        (cell.ubicacionId
                          ? med.ubicaciones.find((u) => u.id === cell.ubicacionId)
                          : med.ubicaciones[0]) ??
                        med.ubicaciones[0] ??
                        null

                      return (
                        <div
                          key={rowIdx}
                          className={`pa-mob-card ${turno === 'PM' ? 'pm' : ''}`}
                        >
                          <div className="pa-mob-card-top">
                            <span className="pa-mob-slot-badge">
                              #{rowIdx + 1} · {timeLabel}
                            </span>
                            <div className="pa-mob-card-tools">
                              <button
                                type="button"
                                className="pa-mob-tool-btn"
                                disabled={rowIdx === 0}
                                onClick={() =>
                                  moverFila(semanaActiva, diaMovilActivo, turno, rowIdx, rowIdx - 1)
                                }
                                aria-label="Subir fila"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="pa-mob-tool-btn"
                                disabled={rowIdx === FILAS_POR_TURNO - 1}
                                onClick={() =>
                                  moverFila(semanaActiva, diaMovilActivo, turno, rowIdx, rowIdx + 1)
                                }
                                aria-label="Bajar fila"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="pa-mob-tool-btn pa-mob-tool-btn--del"
                                onClick={() =>
                                  limpiarCelda(semanaActiva, diaMovilActivo, turno, rowIdx)
                                }
                                aria-label="Quitar médico"
                              >
                                ×
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            className="pa-mob-medico-trigger"
                            onClick={() => {
                              setActiveCell({
                                dia: diaMovilActivo,
                                turno,
                                rowIdx,
                                mobileModal: true,
                              })
                              setCellQuery('')
                            }}
                          >
                            <span className="pa-mob-medico-name">{med.nombreCompleto}</span>
                            <span className="pa-mob-medico-esp">{med.especialidad} · Cambiar</span>
                          </button>

                          <div className="pa-mob-addr-row">
                            {med.ubicaciones.length > 0 ? (
                              <>
                                <select
                                  className="pa-mob-addr-select"
                                  value={ubiSeleccionada?.id ?? med.ubicaciones[0].id}
                                  onChange={(e) =>
                                    cambiarUbicacionCelda(
                                      semanaActiva,
                                      diaMovilActivo,
                                      turno,
                                      rowIdx,
                                      e.target.value,
                                    )
                                  }
                                >
                                  {med.ubicaciones.map((u, uIdx) => {
                                    const txt =
                                      formatearSnapshotDireccion(u) || `Dirección ${uIdx + 1}`
                                    const pinPrefix = u.coords ? '📍 ' : ''
                                    return (
                                      <option key={u.id} value={u.id}>
                                        {pinPrefix}
                                        {med.ubicaciones.length > 1 ? `Dir ${uIdx + 1}: ` : ''}
                                        {txt}
                                      </option>
                                    )
                                  })}
                                </select>
                                <button
                                  type="button"
                                  className={`pa-mob-map-btn ${
                                    ubiSeleccionada?.coords ? 'has-pin' : ''
                                  }`}
                                  onClick={() =>
                                    setPreviewMapa({
                                      medicoNombre: med.nombreCompleto,
                                      direccionTexto:
                                        formatearSnapshotDireccion(ubiSeleccionada) ||
                                        'Sin dirección registrada',
                                      coords: ubiSeleccionada?.coords ?? null,
                                    })
                                  }
                                >
                                  {ubiSeleccionada?.coords ? '📍' : '🗺️'}
                                </button>
                              </>
                            ) : (
                              <span className="pa-cell-addr-single">Sin dirección registrada</span>
                            )}
                          </div>
                        </div>
                      )
                    })}

                    {!verTodas && primeraVaciaIdx !== -1 && (
                      <button
                        type="button"
                        className="pa-mob-add-next"
                        disabled={carteraMedicos.length === 0}
                        onClick={() => {
                          setActiveCell({
                            dia: diaMovilActivo,
                            turno,
                            rowIdx: primeraVaciaIdx,
                            mobileModal: true,
                          })
                          setCellQuery('')
                        }}
                      >
                        + Agregar médico en Fila #{primeraVaciaIdx + 1} (
                        {horaEscalonada(turno, primeraVaciaIdx).label})
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* Proyección automática desde HOY hasta el 31 de diciembre del año en curso */}
        <section className="pa-proj-card">
          <div className="pa-proj-head">
            <div>
              <h3 className="pa-proj-title">
                Proyección Automática de Calendario — Hoy (
                {rangoProyeccion.hoy.toLocaleDateString('es-BO', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
                ) al 31 de diciembre de {rangoProyeccion.anio}
              </h3>
              <p className="pa-proj-sub">
                Se proyecta el ciclo continuo Semana 1 → Semana 2 → Semana 3 → Semana 4 sobre todos
                los días hábiles (Lunes a Viernes). Usa el interruptor de cada fecha para excluir
                días sin actividad o feriados antes de guardar.
              </p>
            </div>
            {diasExcluidos.size > 0 && (
              <div className="pa-proj-tools">
                <button
                  type="button"
                  className="pa-btn"
                  onClick={() => setDiasExcluidos(new Set())}
                >
                  Rehabilitar todos los días ({diasExcluidos.size} excluidos)
                </button>
              </div>
            )}
          </div>

          {mesesProyectados.length === 0 ? (
            <p className="pa-proj-sub">
              No quedan días hábiles entre hoy y el 31 de diciembre de {rangoProyeccion.anio}.
            </p>
          ) : (
            mesesProyectados.map((mes) => (
              <div key={mes.key} className="pa-month-block">
                <h4 className="pa-month-title">
                  <span>{mes.titulo}</span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#6b7a99' }}>
                    {mes.dias.filter((d) => !d.excluido).length} de {mes.dias.length} días activos
                  </span>
                </h4>
                <div className="pa-days-grid">
                  {mes.dias.map((d) => {
                    const totalDia = d.visitasAM.length + d.visitasPM.length
                    const isExpanded = diaExpandido === d.key
                    return (
                      <div
                        key={d.key}
                        className={`pa-day-card ${
                          d.excluido
                            ? 'pa-day-card--disabled'
                            : totalDia > 0
                              ? 'pa-day-card--has-visits'
                              : ''
                        }`}
                      >
                        <div className="pa-day-card-top">
                          <span className="pa-day-date-label">
                            {d.diaCorto}{' '}
                            {d.fecha.toLocaleDateString('es-BO', {
                              day: '2-digit',
                              month: 'short',
                            })}
                          </span>
                          <span className="pa-cycle-pill">Semana {d.semanaCiclo}</span>
                        </div>

                        <div className="pa-day-card-mid">
                          <span className="pa-day-counts">
                            {d.excluido
                              ? 'Día sin actividad (excluido)'
                              : `${totalDia} visita(s) · ${d.visitasAM.length} AM / ${d.visitasPM.length} PM`}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={!d.excluido}
                            className={`pa-day-toggle ${
                              d.excluido ? 'pa-day-toggle--off' : 'pa-day-toggle--on'
                            }`}
                            onClick={() => toggleDiaExcluido(d.key)}
                            title={
                              d.excluido
                                ? 'Clic para habilitar este día en la planificación'
                                : 'Clic para deshabilitar este día (feriado / sin actividad)'
                            }
                          >
                            {d.excluido ? 'Deshabilitado' : 'Activo'}
                          </button>
                        </div>

                        {!d.excluido && totalDia > 0 && (
                          <>
                            <button
                              type="button"
                              className="pa-day-preview-btn"
                              onClick={() =>
                                setDiaExpandido((prev) => (prev === d.key ? null : d.key))
                              }
                            >
                              {isExpanded
                                ? '▲ Ocultar ruta del día'
                                : `▼ Ver ruta (${totalDia} médicos)`}
                            </button>
                            {isExpanded && (
                              <ul className="pa-day-preview-list">
                                {[...d.visitasAM, ...d.visitasPM].map((v, i) => (
                                  <li key={`${v.turno}-${v.fila}-${i}`}>
                                    <span className="pa-prev-time">{v.horaLabel}</span>
                                    <span>
                                      {v.medicoNombre}
                                      {v.destinoDireccion ? ` — ${v.destinoDireccion}` : ''}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* Barra fija inferior en móvil para guardar sin tener que subir toda la pantalla */}
      {resumenProyeccion.visitasTotalesActivas > 0 && visitadorId != null && (
        <div className="pa-mob-sticky-save pa-mobile-only">
          <div className="pa-mob-sticky-info">
            <strong>{resumenProyeccion.visitasTotalesActivas} visitas</strong>
            <span>{resumenProyeccion.diasActivos} días activos → 31/12</span>
          </div>
          <button
            type="button"
            className="pa-btn pa-btn--primary"
            disabled={saving}
            onClick={() => setShowConfirmModal(true)}
          >
            {saving ? 'Guardando…' : 'Guardar Plan'}
          </button>
        </div>
      )}

      {/* Modal selector de médico para móvil */}
      {activeCell?.mobileModal && (
        <div
          className="vt-overlay"
          onClick={() => {
            setActiveCell(null)
            setCellQuery('')
          }}
        >
          <div
            className="vt-modal vt-modal--sm pa-mob-picker-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal
          >
            <div className="vt-modal-head">
              <h3>
                Semana {semanaActiva} · {DIAS.find((x) => x.id === activeCell.dia)?.nombre} ·{' '}
                {activeCell.turno} #{activeCell.rowIdx + 1} (
                {horaEscalonada(activeCell.turno, activeCell.rowIdx).label})
              </h3>
              <button
                type="button"
                className="vt-modal-close"
                onClick={() => {
                  setActiveCell(null)
                  setCellQuery('')
                }}
              >
                ×
              </button>
            </div>
            <div className="pa-mob-picker-body">
              <input
                ref={mobilePickerInputRef}
                type="text"
                className="pa-mob-picker-input"
                placeholder="Buscar médico, especialidad o dirección…"
                value={cellQuery}
                onChange={(e) => setCellQuery(e.target.value)}
              />
              {medicosFiltradosPicker.length === 0 ? (
                <p className="pa-picker-empty" style={{ padding: 20 }}>
                  {carteraMedicos.length === 0
                    ? 'No tienes médicos asignados en tu cartera'
                    : 'Sin coincidencias para tu búsqueda'}
                </p>
              ) : (
                <ul className="pa-mob-picker-list">
                  {medicosFiltradosPicker.map((m) => {
                    const dirResumen =
                      m.ubicaciones[0]?.hospital ||
                      m.ubicaciones[0]?.direccion ||
                      'Sin dirección'
                    return (
                      <li key={m.personaId}>
                        <button
                          type="button"
                          className="pa-mob-picker-item"
                          onClick={() =>
                            asignarMedicoEnCelda(
                              semanaActiva,
                              activeCell.dia,
                              activeCell.turno,
                              activeCell.rowIdx,
                              m,
                            )
                          }
                        >
                          <span className="pa-mob-picker-name">{m.nombreCompleto}</span>
                          <span className="pa-mob-picker-meta">
                            {m.especialidad} · {dirResumen}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de vista previa de la dirección en el mapa */}
      {previewMapa && (
        <div className="vt-overlay" onClick={() => setPreviewMapa(null)}>
          <div className="vt-modal vt-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal>
            <div className="vt-modal-head">
              <h3>Ubicación para la Visita</h3>
              <button type="button" className="vt-modal-close" onClick={() => setPreviewMapa(null)}>
                ×
              </button>
            </div>
            <div className="vt-form" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#1B2A4E' }}>
                {previewMapa.medicoNombre}
              </div>
              <div style={{ fontSize: 12, color: '#5b6b88' }}>
                <strong>Dirección seleccionada:</strong> {previewMapa.direccionTexto}
              </div>
              <UbicacionMapa
                destino={previewMapa.coords}
                etiquetaDestino={`${previewMapa.medicoNombre} — ${previewMapa.direccionTexto}`}
                altura="220px"
              />
              <div className="vt-form-actions">
                <button
                  type="button"
                  className="vt-btn-submit"
                  onClick={() => setPreviewMapa(null)}
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de confirmación de guardado masivo en PostgreSQL */}
      {showConfirmModal && visitadorId != null && (
        <div
          className="vt-overlay"
          onClick={() => {
            if (!saving) setShowConfirmModal(false)
          }}
        >
          <div className="vt-modal vt-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal>
            <div className="vt-modal-head">
              <h3>Confirmar Planificación Anual</h3>
              <button
                type="button"
                className="vt-modal-close"
                disabled={saving}
                onClick={() => setShowConfirmModal(false)}
              >
                ×
              </button>
            </div>
            <div className="vt-form" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="pa-confirm-summary">
                <div>
                  <span>Visitador:</span>
                  <br />
                  <strong>{visitadorNombre}</strong>
                </div>
                <div>
                  <span>Periodo proyectado:</span>
                  <br />
                  <strong>
                    {rangoProyeccion.hoy.toLocaleDateString('es-BO')} → 31/12/{rangoProyeccion.anio}
                  </strong>
                </div>
                <div>
                  <span>Días hábiles activos:</span>
                  <br />
                  <strong>
                    {resumenProyeccion.diasActivos} activos ({resumenProyeccion.diasInactivos}{' '}
                    excluidos)
                  </strong>
                </div>
                <div>
                  <span>Total a insertar en BD:</span>
                  <br />
                  <strong>{resumenProyeccion.visitasTotalesActivas} visitas programadas</strong>
                </div>
              </div>

              <label className="pa-replace-check">
                <input
                  type="checkbox"
                  checked={reemplazarPendientes}
                  onChange={(e) => setReemplazarPendientes(e.target.checked)}
                />
                <span>
                  Reemplazar mis visitas pendientes (<code>por_visitar</code>) existentes en este
                  mismo rango de fechas (las visitas ya realizadas nunca se tocan).
                </span>
              </label>

              <div className="vt-form-actions">
                <button
                  type="button"
                  className="vt-btn-cancel"
                  disabled={saving}
                  onClick={() => setShowConfirmModal(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="vt-btn-submit"
                  disabled={saving}
                  onClick={handleConfirmarGuardado}
                >
                  {saving
                    ? 'Insertando visitas…'
                    : `Guardar ${resumenProyeccion.visitasTotalesActivas} visitas`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
