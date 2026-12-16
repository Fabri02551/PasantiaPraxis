import { useState, useMemo, useEffect, useCallback, useRef } from 'react'
import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import { SidebarMenu } from '../../components/SidebarMenu/SidebarMenu'
import { ColumnChart } from '../../../admin/components/Charts/Charts'
import { MapPicker } from '../../../admin/components/MapPicker/MapPicker'
import { ClasificacionPicker, MiniClasificacion } from '../../../core/components/ClasificacionPicker/ClasificacionPicker'
import { Toast } from '../../../core/components/Toast/Toast'
import { authService, type CurrentUser } from '../../../auth/services/auth.service'
import { medicoService, type MedicoBE } from '../../../core/services/medico.service'
import { institucionService, type InstitucionBE } from '../../../core/services/institucion.service'
import { personaService, type Persona } from '../../../core/services/persona.service'
import { especialidadService, type Especialidad } from '../../../core/services/especialidad.service'
import { ciudadService, type Ciudad } from '../../../core/services/ciudad.service'
import {
  SOLICITUDES_UPDATED_EVENT,
  solicitudService,
  type SolicitudCarteraBE,
} from '../../../core/services/solicitud.service'
import type { VisitaBE, VisitaLaboratorioResumenBE } from '../../../core/services/visita.service'
import type { VentaBE } from '../../../core/services/venta.service'
import { storage } from '../../../core/lib/storage'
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
  ubicacionesDeMedico,
  ultimaVisitaDeMedico,
  type AnalyticsSnapshot,
  type EstadoVentas,
  type FuenteComercial,
} from '../../../core/utils/analytics'
import { displayMedico } from '../../../core/utils/medicoPrefix'
import {
  hospitalFromDireccion,
  firstDireccionTexto,
  normalizeUbicaciones,
  type UbicacionMedico,
} from '../../../core/utils/medicoDireccion'
import { useNotificaciones } from '../../hooks/useNotificaciones'
import './Cartera.css'
import '../../../admin/views/Visitadores/Visitadores.css'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({ iconRetinaUrl: markerIcon2x, iconUrl: markerIcon, shadowUrl: markerShadow })

type View = 'home' | 'registro' | 'calendario' | 'planificador' | 'planificador-anual' | 'perfil' | 'notificaciones' | 'medicos' | 'instituciones' | 'comentarios' | 'historial' | 'cartera' | 'completar-visita'

interface Props {
  onNavigate: (view: View) => void
  currentView: View
  onLogout: () => void
}

type EntradaCartera = {
  id: string
  tipo: 'medico' | 'institucion'
  nombre: string
  sexo?: string
  subtitulo: string
  ubicacion: string
  institucionRaw?: InstitucionBE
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

interface EditMedicoSolicitudForm {
  id: number
  nombre: string
  primerApellido: string
  segundoApellido: string
  sexo: string
  nacimiento: string
  codigo: string
  matricula: string
  especialidad: string
  telefono: string
  email: string
  ci: string
  horario: string
  frecuenciaVisita: string
  descripcion: string
  ciudad: string
  esParticular: boolean
  clasificacion: number
  ubicaciones: UbicacionMedico[]
  notasExtra: Record<string, unknown>
  motivo: string
}

interface EditInstitucionSolicitudForm {
  id: number
  nombre: string
  razonSocial: string
  nit: string
  tipoContrato: string
  telefono: string
  correo: string
  ciudad: string
  esParticular: boolean
  clasificacion: number
  ubicaciones: UbicacionMedico[]
  motivo: string
}

type FiltroTipo = 'todos' | 'medico' | 'institucion'

const MESES = opcionesMeses(18)
const reqLabelStyle: React.CSSProperties = { color: '#8a9ab5', fontWeight: 400, fontSize: 10, opacity: 0.85, marginLeft: 4, textTransform: 'lowercase' }
const optLabelStyle: React.CSSProperties = { color: '#8a9ab5', fontWeight: 400, fontSize: 10, opacity: 0.75, marginLeft: 4, textTransform: 'lowercase' }

const coordsCercaDeMi = (): [number, number] | null => {
  const u = storage.getUbicacion()
  return u && Number.isFinite(u.latitud) && Number.isFinite(u.longitud) ? [u.latitud, u.longitud] : null
}

export const CarteraView: React.FC<Props> = ({ onNavigate, currentView, onLogout }) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>('todos')
  const [entradas, setEntradas] = useState<EntradaCartera[]>([])
  const [usuario, setUsuario] = useState<CurrentUser | null>(null)
  const [ciudades, setCiudades] = useState<Ciudad[]>([])
  const [especialidades, setEspecialidades] = useState<Especialidad[]>([])
  const [conteos, setConteos] = useState({ medicos: 0, instituciones: 0 })
  const [loading, setLoading] = useState(false)

  // Solicitudes propias del visitador (para saber qué registros están en revisión)
  const [misSolicitudes, setMisSolicitudes] = useState<SolicitudCarteraBE[]>([])
  const { nuevas: notifNuevas } = useNotificaciones()

  // Lectura ampliada
  const [selected, setSelected] = useState<EntradaCartera | null>(null)
  const [detalleMedico, setDetalleMedico] = useState<DetalleMedico | null>(null)
  const [detalleLoading, setDetalleLoading] = useState(false)
  const [mes, setMes] = useState(mesActual())

  // Modales de Solicitud al Admin (NO editan ni eliminan directo)
  const [loadingForm, setLoadingForm] = useState(false)
  const [editMedicoReq, setEditMedicoReq] = useState<EditMedicoSolicitudForm | null>(null)
  const [editInstReq, setEditInstReq] = useState<EditInstitucionSolicitudForm | null>(null)
  const [deleteReqTarget, setDeleteReqTarget] = useState<EntradaCartera | null>(null)
  const [deleteMotivo, setDeleteMotivo] = useState('')
  const [submittingReq, setSubmittingReq] = useState(false)
  const submittingRef = useRef(false)

  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)

  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4500)
  }, [])

  const cargarMisSolicitudes = useCallback(async () => {
    try {
      const list = await solicitudService.mias()
      if (Array.isArray(list)) setMisSolicitudes(list)
    } catch {
      /* sin conexión */
    }
  }, [])

  useEffect(() => {
    cargarMisSolicitudes()
    window.addEventListener(SOLICITUDES_UPDATED_EVENT, cargarMisSolicitudes)
    return () => window.removeEventListener(SOLICITUDES_UPDATED_EVENT, cargarMisSolicitudes)
  }, [cargarMisSolicitudes])

  useEffect(() => {
    let cancelled = false
    ciudadService
      .list()
      .then((data) => {
        if (!cancelled) setCiudades(Array.isArray(data) ? data.filter((c) => c.status !== false) : [])
      })
      .catch(() => {
        if (!cancelled) setCiudades([])
      })
    especialidadService
      .list()
      .then((data) => {
        if (!cancelled) setEspecialidades(Array.isArray(data) ? data : [])
      })
      .catch(() => {
        if (!cancelled) setEspecialidades([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    authService
      .getMe()
      .then(async (me) => {
        if (cancelled) return
        setUsuario(me)
        const yo = me.persona_id
        if (!yo) {
          setLoading(false)
          return
        }

        const [medicosRes, institucionesRaw, espRaw] = await Promise.all([
          medicoService
            .listByVisitador(yo)
            .catch(() =>
              medicoService
                .list()
                .then((list) => (Array.isArray(list) ? list.filter((m) => m.visitador_id === yo) : []))
                .catch(() => []),
            ),
          institucionService.list().catch(() => []),
          especialidadService.list().catch(() => []),
        ])

        if (cancelled) return

        const especialidadDe = new Map<(typeof espRaw)[number]['id'], string>()
        if (Array.isArray(espRaw)) {
          espRaw.forEach((es) => especialidadDe.set(es.id, es.nombre))
        }

        const institucionesME = (Array.isArray(institucionesRaw) ? institucionesRaw : []).filter(
          (i) => i.visitador_id === yo && i.status !== false,
        )

        const medicos: EntradaCartera[] = await Promise.all(
          (medicosRes || []).map(async (b) => {
            let nombre = ''
            let sexo = b.sexo || undefined
            if (b.nombre) {
              nombre = `${b.nombre} ${b.primer_apellido || ''}${b.segundo_apellido ? ' ' + b.segundo_apellido : ''}`.trim()
            } else {
              try {
                const p = await personaService.getById(b.persona_id)
                nombre = `${p.nombre || ''} ${p.primer_apellido || ''}${p.segundo_apellido ? ' ' + p.segundo_apellido : ''}`.trim()
                sexo = p.sexo || undefined
              } catch {
                nombre = `Médico ${b.matricula || b.persona_id}`
              }
            }

            return {
              id: String(b.persona_id),
              tipo: 'medico' as const,
              nombre: nombre || `Médico ${b.matricula || b.persona_id}`,
              sexo,
              subtitulo: b.especialidad || especialidadDe.get(b.especialidad_id) || String(b.especialidad_id),
              ubicacion: hospitalFromDireccion(b.direccion) || 'Sin institución',
            }
          }),
        )

        const instituciones: EntradaCartera[] = (institucionesME as InstitucionBE[]).map((b) => ({
          id: String(b.id),
          tipo: 'institucion' as const,
          nombre: b.nombre || `Institución ${b.id}`,
          subtitulo: b.razon_social || b.tipo_contrato || (b.nit ? `NIT ${b.nit}` : 'Institución'),
          ubicacion: firstDireccionTexto(b.direccion) || 'Sin dirección registrada',
          institucionRaw: b,
        }))

        if (cancelled) return
        setConteos({ medicos: medicos.length, instituciones: instituciones.length })
        setEntradas([...medicos, ...instituciones])
      })
      .catch((err) => {
        if (cancelled) return
        console.warn('[Cartera] Error al cargar cartera', err)
        setEntradas([])
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const pendientesPorClave = useMemo(() => {
    const map = new Map<string, SolicitudCarteraBE>()
    for (const s of misSolicitudes) {
      if (s.estado === 'pendiente') {
        map.set(`${s.entidad_tipo}:${s.entidad_id}`, s)
      }
    }
    return map
  }, [misSolicitudes])

  const pendienteDe = useCallback(
    (e: EntradaCartera) => pendientesPorClave.get(`${e.tipo}:${e.id}`) ?? null,
    [pendientesPorClave],
  )

  const iniciarSolicitudEdicion = useCallback(
    async (entrada: EntradaCartera) => {
      if (pendienteDe(entrada)) {
        showToast('Este registro ya tiene una solicitud pendiente de revisión', 'info')
        return
      }

      if (entrada.tipo === 'institucion') {
        setLoadingForm(true)
        try {
          const inst = entrada.institucionRaw ?? (await institucionService.getById(Number(entrada.id)))
          const ubicaciones = normalizeUbicaciones(inst.direccion)
          setEditInstReq({
            id: inst.id,
            nombre: inst.nombre || '',
            razonSocial: inst.razon_social || '',
            nit: inst.nit || '',
            tipoContrato: inst.tipo_contrato || '',
            telefono: inst.telefono || '',
            correo: inst.correo || '',
            ciudad: inst.ciudad_id ? String(inst.ciudad_id) : '',
            esParticular: inst.es_particular ?? false,
            clasificacion: inst.clasificacion ?? 0,
            ubicaciones:
              ubicaciones.length > 0
                ? ubicaciones
                : [{ id: 'u0', direccion: '', detalle: '', coords: coordsCercaDeMi() }],
            motivo: '',
          })
        } catch {
          showToast('No se pudieron cargar los datos de la institución', 'error')
        } finally {
          setLoadingForm(false)
        }
        return
      }

      const pid = Number(entrada.id)
      setLoadingForm(true)
      try {
        const [medico, persona] = await Promise.all([
          medicoService.getById(pid),
          personaService.getById(pid).catch(() => null),
        ])
        const ubicaciones = normalizeUbicaciones(medico.direccion)
        const notasObj =
          medico.notas && typeof medico.notas === 'object' && !Array.isArray(medico.notas)
            ? { ...(medico.notas as Record<string, unknown>) }
            : {}
        const descripcion = typeof notasObj.descripcion === 'string' ? notasObj.descripcion : ''
        const horario =
          typeof notasObj.programacion === 'string'
            ? notasObj.programacion
            : typeof notasObj.horario === 'string'
              ? notasObj.horario
              : ''
        delete notasObj.descripcion
        delete notasObj.programacion
        delete notasObj.horario

        const rawSexo = (persona?.sexo || entrada.sexo || '').trim().toLowerCase()
        const sexoNorm =
          rawSexo === 'f' || rawSexo.startsWith('fem')
            ? 'femenino'
            : 'masculino'

        const nacStr = persona?.nacimiento ? String(persona.nacimiento).slice(0, 10) : ''

        setEditMedicoReq({
          id: pid,
          nombre: persona?.nombre || '',
          primerApellido: persona?.primer_apellido || '',
          segundoApellido: persona?.segundo_apellido || '',
          sexo: sexoNorm,
          nacimiento: nacStr,
          codigo: medico.codigo || '',
          matricula: medico.matricula || '',
          especialidad: String(medico.especialidad_id || ''),
          telefono: persona?.telefono || '',
          email: persona?.correo || '',
          ci: persona?.ci || '',
          horario,
          frecuenciaVisita: medico.frecuencia_visita || '',
          descripcion,
          ciudad: persona?.ciudad_id ? String(persona.ciudad_id) : '',
          esParticular: medico.es_particular ?? true,
          clasificacion: medico.clasificacion ?? 0,
          ubicaciones:
            ubicaciones.length > 0
              ? ubicaciones
              : [{ id: 'u0', direccion: '', detalle: '', hospital: '', coords: coordsCercaDeMi() }],
          notasExtra: notasObj,
          motivo: '',
        })
      } catch {
        showToast('No se pudieron cargar los datos del médico', 'error')
      } finally {
        setLoadingForm(false)
      }
    },
    [pendienteDe, showToast],
  )

  const iniciarSolicitudBaja = useCallback(
    (entrada: EntradaCartera) => {
      if (pendienteDe(entrada)) {
        showToast('Este registro ya tiene una solicitud pendiente de revisión', 'info')
        return
      }
      setDeleteMotivo('')
      setDeleteReqTarget(entrada)
    },
    [pendienteDe, showToast],
  )

  const enviarSolicitudEdicionMedico = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editMedicoReq || submittingRef.current) return
    if (!editMedicoReq.motivo.trim()) {
      showToast('Indica el motivo de la solicitud de edición', 'error')
      return
    }
    const ubicacionesValidas = editMedicoReq.ubicaciones.filter(
      (u) =>
        u.direccion.trim() ||
        u.detalle.trim() ||
        (u.hospital && u.hospital.trim()) ||
        u.coords != null,
    )
    const notasMerged: Record<string, unknown> = { ...editMedicoReq.notasExtra }
    if (editMedicoReq.horario.trim()) {
      notasMerged.programacion = editMedicoReq.horario.trim()
    }
    if (editMedicoReq.descripcion.trim()) {
      notasMerged.descripcion = editMedicoReq.descripcion.trim()
    }

    submittingRef.current = true
    setSubmittingReq(true)
    try {
      await solicitudService.crear({
        entidad_tipo: 'medico',
        entidad_id: editMedicoReq.id,
        accion: 'editar',
        motivo_visitador: editMedicoReq.motivo.trim(),
        datos_propuestos: {
          nombre: editMedicoReq.nombre.trim(),
          primer_apellido: editMedicoReq.primerApellido.trim(),
          segundo_apellido: editMedicoReq.segundoApellido.trim(),
          sexo: editMedicoReq.sexo,
          correo: editMedicoReq.email.trim(),
          telefono: editMedicoReq.telefono.trim(),
          ci: editMedicoReq.ci.trim(),
          nacimiento: editMedicoReq.nacimiento.trim() || null,
          ciudad_id: editMedicoReq.ciudad ? Number(editMedicoReq.ciudad) : null,
          codigo: editMedicoReq.codigo.trim() || null,
          matricula: editMedicoReq.matricula.trim(),
          especialidad_id: Number(editMedicoReq.especialidad),
          es_particular: editMedicoReq.esParticular,
          clasificacion: editMedicoReq.clasificacion,
          frecuencia_visita: editMedicoReq.frecuenciaVisita.trim() || null,
          direccion: ubicacionesValidas,
          notas: notasMerged,
        },
      })
      setEditMedicoReq(null)
      await cargarMisSolicitudes()
      showToast('Solicitud de edición enviada ✓ Quedó pendiente de aprobación por el administrador', 'success')
    } catch (err) {
      showToast(`No se pudo enviar la solicitud ✗ ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      submittingRef.current = false
      setSubmittingReq(false)
    }
  }

  const enviarSolicitudEdicionInstitucion = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editInstReq || submittingRef.current) return
    if (!editInstReq.motivo.trim()) {
      showToast('Indica el motivo de la solicitud de edición', 'error')
      return
    }
    const ubicacionesValidas = editInstReq.ubicaciones.filter(
      (u) =>
        u.direccion.trim() ||
        u.detalle.trim() ||
        (u.hospital && u.hospital.trim()) ||
        u.coords != null,
    )
    submittingRef.current = true
    setSubmittingReq(true)
    try {
      await solicitudService.crear({
        entidad_tipo: 'institucion',
        entidad_id: editInstReq.id,
        accion: 'editar',
        motivo_visitador: editInstReq.motivo.trim(),
        datos_propuestos: {
          nombre: editInstReq.nombre.trim(),
          razon_social: editInstReq.razonSocial.trim(),
          nit: editInstReq.nit.trim(),
          tipo_contrato: editInstReq.tipoContrato.trim(),
          telefono: editInstReq.telefono.trim(),
          correo: editInstReq.correo.trim(),
          ciudad_id: editInstReq.ciudad ? Number(editInstReq.ciudad) : null,
          es_particular: editInstReq.esParticular,
          clasificacion: editInstReq.clasificacion,
          direccion: ubicacionesValidas,
        },
      })
      setEditInstReq(null)
      await cargarMisSolicitudes()
      showToast('Solicitud de edición enviada ✓ Quedó pendiente de aprobación por el administrador', 'success')
    } catch (err) {
      showToast(`No se pudo enviar la solicitud ✗ ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      submittingRef.current = false
      setSubmittingReq(false)
    }
  }

  const enviarSolicitudBaja = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!deleteReqTarget || submittingRef.current) return
    if (!deleteMotivo.trim()) {
      showToast('Indica el motivo por el cual solicitas la eliminación', 'error')
      return
    }
    submittingRef.current = true
    setSubmittingReq(true)
    try {
      await solicitudService.crear({
        entidad_tipo: deleteReqTarget.tipo,
        entidad_id: Number(deleteReqTarget.id),
        accion: 'eliminar',
        motivo_visitador: deleteMotivo.trim(),
      })
      setDeleteReqTarget(null)
      setDeleteMotivo('')
      await cargarMisSolicitudes()
      showToast('Solicitud de eliminación enviada ✓ El administrador revisará tu petición', 'success')
    } catch (err) {
      showToast(`No se pudo enviar la solicitud ✗ ${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      submittingRef.current = false
      setSubmittingReq(false)
    }
  }

  const abrirLecturaAmpliada = useCallback(
    async (entrada: EntradaCartera) => {
      setSelected(entrada)
      if (entrada.tipo === 'institucion') {
        setDetalleMedico(null)
        setDetalleLoading(false)
        if (!entrada.institucionRaw) {
          setDetalleLoading(true)
          try {
            const inst = await institucionService.getById(Number(entrada.id))
            setSelected({ ...entrada, institucionRaw: inst })
          } catch {
            showToast('No se pudo ampliar la información de la institución', 'error')
          } finally {
            setDetalleLoading(false)
          }
        }
        return
      }

      const medicoId = Number(entrada.id)
      setDetalleMedico(null)
      setDetalleLoading(true)
      setMes(mesActual())
      try {
        const data = await getDetalleMedicoVisitador(medicoId)
        setDetalleMedico(data as DetalleMedico)
        const claves = data.visitas
          .filter(esRealizada)
          .map((v) => fechaDeVisitaReal(v))
          .filter((d): d is Date => d != null)
          .map(mesKey)
          .sort()
        setMes(claves[claves.length - 1] ?? mesActual())
      } catch (err) {
        console.warn('[Cartera] detalle de médico no disponible', err)
        showToast('No se pudo cargar la lectura ampliada del médico', 'error')
      } finally {
        setDetalleLoading(false)
      }
    },
    [showToast],
  )

  const cerrarLecturaAmpliada = () => {
    setSelected(null)
    setDetalleMedico(null)
    setDetalleLoading(false)
  }

  const ciudadNombre = useCallback(
    (ciudadId?: number | null) => {
      if (ciudadId == null) return '—'
      return ciudades.find((c) => c.id === ciudadId)?.nombre || '—'
    },
    [ciudades],
  )

  const snapshot = useMemo<AnalyticsSnapshot | null>(() => {
    if (!detalleMedico?.medico) return null
    const personas = new Map<number, Persona>()
    if (detalleMedico.persona) personas.set(detalleMedico.medico.persona_id, detalleMedico.persona)
    if (detalleMedico.visitador && detalleMedico.medico.visitador_id != null) {
      personas.set(detalleMedico.medico.visitador_id, detalleMedico.visitador)
    }
    const medicos = new Map<number, MedicoBE>([[detalleMedico.medico.persona_id, detalleMedico.medico]])
    const espMap = new Map<number, { id: number; nombre: string; codigo: string; status: boolean }>()
    if (detalleMedico.especialidad) espMap.set(detalleMedico.especialidad.id, detalleMedico.especialidad)
    return {
      visitas: detalleMedico.visitas,
      labs: detalleMedico.labs,
      ventas: detalleMedico.ventas,
      ventasFuente: detalleMedico.ventasFuente,
      ventasEstado: detalleMedico.ventasEstado,
      personas,
      medicos,
      visitadores: [],
      especialidades: espMap,
      instituciones: new Map(),
    }
  }, [detalleMedico])

  const medicoId = selected?.tipo === 'medico' ? Number(selected.id) : null
  const metrica = useMemo(
    () => (snapshot && medicoId != null ? metricasDeMedico(snapshot, medicoId, mes) : null),
    [snapshot, medicoId, mes],
  )
  const ultima = useMemo(
    () => (snapshot && medicoId != null ? ultimaVisitaDeMedico(snapshot, medicoId) : null),
    [snapshot, medicoId],
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return entradas.filter((e) => {
      if (filtroTipo !== 'todos' && e.tipo !== filtroTipo) return false
      if (!q) return true
      return (
        e.nombre.toLowerCase().includes(q) ||
        e.subtitulo.toLowerCase().includes(q) ||
        e.ubicacion.toLowerCase().includes(q) ||
        e.tipo.toLowerCase().includes(q)
      )
    })
  }, [search, entradas, filtroTipo])

  const resumenNombre = usuario ? [usuario.nombre, usuario.primer_apellido].filter(Boolean).join(' ').trim() : '…'
  const resumenAsignado = (e: EntradaCartera) => (e.tipo === 'medico' ? displayMedico(e.sexo, e.nombre) : e.nombre)

  // Modales compartidos (visibles tanto desde el listado como desde la lectura ampliada)
  const modalesSolicitud = (
    <>
      {editMedicoReq && (
        <div
          className="vt-overlay cartera-req-overlay"
          onClick={() => { if (!submittingRef.current) setEditMedicoReq(null) }}
        >
          <div className="vt-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="vt-modal-head">
              <h3>Solicitar edición de médico</h3>
              <button
                className="vt-modal-close"
                onClick={() => { if (!submittingRef.current) setEditMedicoReq(null) }}
                aria-label="Cerrar"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={enviarSolicitudEdicionMedico} className="vt-form">
              <div className="cartera-req-notice">
                Los cambios <strong>no se aplican de inmediato</strong>: se enviará una solicitud con notificación al administrador para que los apruebe o rechace.
              </div>
              <label>
                Motivo de la modificación <span style={reqLabelStyle}>* obligatorio</span>
                <textarea
                  required
                  value={editMedicoReq.motivo}
                  onChange={(e) => setEditMedicoReq({ ...editMedicoReq, motivo: e.target.value })}
                  placeholder="Ej. Actualización de número de teléfono y nueva dirección de consultorio..."
                />
              </label>
              <label>Nombre <span style={reqLabelStyle}>* obligatorio</span><input required value={editMedicoReq.nombre} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, nombre: e.target.value })} /></label>
              <label>Primer Apellido <span style={reqLabelStyle}>* obligatorio</span><input required value={editMedicoReq.primerApellido} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, primerApellido: e.target.value })} /></label>
              <label>Segundo Apellido <span style={optLabelStyle}>(opcional)</span><input value={editMedicoReq.segundoApellido} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, segundoApellido: e.target.value })} /></label>
              <label>Sexo <span style={reqLabelStyle}>* obligatorio</span>
                <select required value={editMedicoReq.sexo} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, sexo: e.target.value })}>
                  <option value="masculino">Masculino</option>
                  <option value="femenino">Femenino</option>
                </select>
              </label>
              <label>Matrícula <span style={reqLabelStyle}>* obligatorio</span><input required value={editMedicoReq.matricula} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, matricula: e.target.value })} /></label>
              <label>Especialidad <span style={reqLabelStyle}>* obligatorio</span>
                <select required value={editMedicoReq.especialidad} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, especialidad: e.target.value })}>
                  <option value="">Seleccione especialidad</option>
                  {especialidades.map((es) => (
                    <option key={es.id} value={String(es.id)}>{es.nombre} ({es.codigo})</option>
                  ))}
                </select>
              </label>
              <label>Teléfono <span style={optLabelStyle}>(opcional)</span><input value={editMedicoReq.telefono} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, telefono: e.target.value })} /></label>
              <label>Correo / Email <span style={optLabelStyle}>(opcional)</span><input type="email" value={editMedicoReq.email} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, email: e.target.value })} /></label>
              <label>C.I. <span style={optLabelStyle}>(opcional)</span><input value={editMedicoReq.ci} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, ci: e.target.value })} /></label>
              <label>Fecha de nacimiento <span style={optLabelStyle}>(opcional)</span><input type="date" value={editMedicoReq.nacimiento} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, nacimiento: e.target.value })} /></label>
              <label>Ciudad <span style={optLabelStyle}>(opcional)</span>
                <select value={editMedicoReq.ciudad} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, ciudad: e.target.value })}>
                  <option value="">Seleccione ciudad</option>
                  {ciudades.map((c) => <option key={c.id} value={String(c.id)}>{c.nombre}</option>)}
                </select>
              </label>
              <label>Horario / Programación <span style={optLabelStyle}>(opcional)</span>
                <input value={editMedicoReq.horario} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, horario: e.target.value })} placeholder="Ej. Lun a Vie 09:00-12:00 / SEM 2 JUE PM" />
              </label>
              <label>Frecuencia de visita <span style={optLabelStyle}>(opcional)</span>
                <input value={editMedicoReq.frecuenciaVisita} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, frecuenciaVisita: e.target.value })} placeholder="Ej. Semanal, Quincenal, Mensual" />
              </label>
              <label>Código interno <span style={optLabelStyle}>(opcional)</span>
                <input value={editMedicoReq.codigo} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, codigo: e.target.value })} placeholder="Ej. COD-001" />
              </label>
              <div className="cartera-tipo-clasif-row">
                <label className="cartera-particular-check">
                  <input
                    type="checkbox"
                    checked={editMedicoReq.esParticular}
                    onChange={(e) => setEditMedicoReq({ ...editMedicoReq, esParticular: e.target.checked })}
                  />
                  Particular
                </label>
                <div className="cartera-clasif-wrap">
                  <ClasificacionPicker
                    value={editMedicoReq.clasificacion}
                    onChange={(v) => setEditMedicoReq({ ...editMedicoReq, clasificacion: v })}
                  />
                </div>
              </div>
              <label>Descripción / Notas <span style={optLabelStyle}>(opcional)</span><textarea value={editMedicoReq.descripcion} onChange={(e) => setEditMedicoReq({ ...editMedicoReq, descripcion: e.target.value })} /></label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#1B2A4E' }}>Ubicaciones</span>
                {editMedicoReq.ubicaciones.map((u, idx) => (
                  <div key={u.id} style={{ border: '1px solid #e8ecf1', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 8, background: '#fcfcfd' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#1B2A4E' }}>Ubicación {idx + 1}</span>
                      <button
                        type="button"
                        className="vt-btn-cancel"
                        onClick={() => setEditMedicoReq({ ...editMedicoReq, ubicaciones: editMedicoReq.ubicaciones.filter((_, i) => i !== idx) })}
                        disabled={editMedicoReq.ubicaciones.length <= 1}
                      >
                        Quitar
                      </button>
                    </div>
                    <label style={{ fontSize: 11, fontWeight: 600 }}>
                      Institución / Consultorio (opcional)
                      <input
                        value={u.hospital || ''}
                        placeholder="Ej. Clínica Foianini / Centro Médico"
                        onChange={(e) =>
                          setEditMedicoReq({
                            ...editMedicoReq,
                            ubicaciones: editMedicoReq.ubicaciones.map((x, i) => (i === idx ? { ...x, hospital: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    <label style={{ fontSize: 11, fontWeight: 600 }}>
                      Dirección
                      <input
                        value={u.direccion}
                        onChange={(e) =>
                          setEditMedicoReq({
                            ...editMedicoReq,
                            ubicaciones: editMedicoReq.ubicaciones.map((x, i) => (i === idx ? { ...x, direccion: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    <label style={{ fontSize: 11, fontWeight: 600 }}>
                      Detalle de la ubicación
                      <input
                        value={u.detalle}
                        onChange={(e) =>
                          setEditMedicoReq({
                            ...editMedicoReq,
                            ubicaciones: editMedicoReq.ubicaciones.map((x, i) => (i === idx ? { ...x, detalle: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    <MapPicker
                      coords={u.coords}
                      onChange={(c) =>
                        setEditMedicoReq({
                          ...editMedicoReq,
                          ubicaciones: editMedicoReq.ubicaciones.map((x, i) => (i === idx ? { ...x, coords: c } : x)),
                        })
                      }
                      onClear={() =>
                        setEditMedicoReq({
                          ...editMedicoReq,
                          ubicaciones: editMedicoReq.ubicaciones.map((x, i) => (i === idx ? { ...x, coords: null } : x)),
                        })
                      }
                      height={150}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="vt-btn vt-btn--ver"
                  onClick={() =>
                    setEditMedicoReq({
                      ...editMedicoReq,
                      ubicaciones: [...editMedicoReq.ubicaciones, { id: `u${Date.now()}`, direccion: '', detalle: '', coords: coordsCercaDeMi() }],
                    })
                  }
                  style={{ alignSelf: 'flex-start' }}
                >
                  + Agregar ubicación
                </button>
              </div>
              <div className="vt-form-actions">
                <button type="button" className="vt-btn-cancel" onClick={() => setEditMedicoReq(null)} disabled={submittingReq}>
                  Cancelar
                </button>
                <button type="submit" className="vt-btn-submit" disabled={submittingReq}>
                  {submittingReq ? 'Enviando solicitud…' : 'Enviar solicitud al Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editInstReq && (
        <div
          className="vt-overlay cartera-req-overlay"
          onClick={() => { if (!submittingRef.current) setEditInstReq(null) }}
        >
          <div className="vt-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="vt-modal-head">
              <h3>Solicitar edición de institución</h3>
              <button
                className="vt-modal-close"
                onClick={() => { if (!submittingRef.current) setEditInstReq(null) }}
                aria-label="Cerrar"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={enviarSolicitudEdicionInstitucion} className="vt-form">
              <div className="cartera-req-notice">
                Los cambios <strong>no se aplican de inmediato</strong>: se enviará una solicitud con notificación al administrador para su aprobación.
              </div>
              <label>
                Motivo de la modificación <span style={reqLabelStyle}>* obligatorio</span>
                <textarea
                  required
                  value={editInstReq.motivo}
                  onChange={(e) => setEditInstReq({ ...editInstReq, motivo: e.target.value })}
                  placeholder="Ej. Corrección de dirección o actualización de teléfono de contacto..."
                />
              </label>
              <label>Nombre <span style={reqLabelStyle}>* obligatorio</span><input required value={editInstReq.nombre} onChange={(e) => setEditInstReq({ ...editInstReq, nombre: e.target.value })} /></label>
              <label>Razón Social <span style={optLabelStyle}>(opcional)</span><input value={editInstReq.razonSocial} onChange={(e) => setEditInstReq({ ...editInstReq, razonSocial: e.target.value })} /></label>
              <label>NIT <span style={reqLabelStyle}>* obligatorio</span><input required value={editInstReq.nit} onChange={(e) => setEditInstReq({ ...editInstReq, nit: e.target.value })} /></label>
              <label>Tipo de Contrato <span style={optLabelStyle}>(opcional)</span><input value={editInstReq.tipoContrato} onChange={(e) => setEditInstReq({ ...editInstReq, tipoContrato: e.target.value })} /></label>
              <label>Ciudad <span style={optLabelStyle}>(opcional)</span>
                <select value={editInstReq.ciudad} onChange={(e) => setEditInstReq({ ...editInstReq, ciudad: e.target.value })}>
                  <option value="">Seleccione ciudad</option>
                  {ciudades.map((c) => <option key={c.id} value={String(c.id)}>{c.nombre}</option>)}
                </select>
              </label>
              <label>Teléfono <span style={optLabelStyle}>(opcional)</span><input value={editInstReq.telefono} onChange={(e) => setEditInstReq({ ...editInstReq, telefono: e.target.value })} /></label>
              <label>Correo / Email <span style={optLabelStyle}>(opcional)</span><input type="email" value={editInstReq.correo} onChange={(e) => setEditInstReq({ ...editInstReq, correo: e.target.value })} /></label>
              <div className="cartera-tipo-clasif-row">
                <label className="cartera-particular-check">
                  <input
                    type="checkbox"
                    checked={editInstReq.esParticular}
                    onChange={(e) => setEditInstReq({ ...editInstReq, esParticular: e.target.checked })}
                  />
                  Particular
                </label>
                <div className="cartera-clasif-wrap">
                  <ClasificacionPicker
                    value={editInstReq.clasificacion}
                    onChange={(v) => setEditInstReq({ ...editInstReq, clasificacion: v })}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#1B2A4E' }}>Ubicaciones</span>
                {editInstReq.ubicaciones.map((u, idx) => (
                  <div key={u.id} style={{ border: '1px solid #e8ecf1', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 8, background: '#fcfcfd' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#1B2A4E' }}>Ubicación {idx + 1}</span>
                      <button
                        type="button"
                        className="vt-btn-cancel"
                        onClick={() => setEditInstReq({ ...editInstReq, ubicaciones: editInstReq.ubicaciones.filter((_, i) => i !== idx) })}
                        disabled={editInstReq.ubicaciones.length <= 1}
                      >
                        Quitar
                      </button>
                    </div>
                    <label style={{ fontSize: 11, fontWeight: 600 }}>
                      Dirección
                      <input
                        value={u.direccion}
                        onChange={(e) =>
                          setEditInstReq({
                            ...editInstReq,
                            ubicaciones: editInstReq.ubicaciones.map((x, i) => (i === idx ? { ...x, direccion: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    <label style={{ fontSize: 11, fontWeight: 600 }}>
                      Detalle
                      <input
                        value={u.detalle}
                        onChange={(e) =>
                          setEditInstReq({
                            ...editInstReq,
                            ubicaciones: editInstReq.ubicaciones.map((x, i) => (i === idx ? { ...x, detalle: e.target.value } : x)),
                          })
                        }
                      />
                    </label>
                    <MapPicker
                      coords={u.coords}
                      onChange={(c) =>
                        setEditInstReq({
                          ...editInstReq,
                          ubicaciones: editInstReq.ubicaciones.map((x, i) => (i === idx ? { ...x, coords: c } : x)),
                        })
                      }
                      onClear={() =>
                        setEditInstReq({
                          ...editInstReq,
                          ubicaciones: editInstReq.ubicaciones.map((x, i) => (i === idx ? { ...x, coords: null } : x)),
                        })
                      }
                      height={150}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="vt-btn vt-btn--ver"
                  onClick={() =>
                    setEditInstReq({
                      ...editInstReq,
                      ubicaciones: [...editInstReq.ubicaciones, { id: `u${Date.now()}`, direccion: '', detalle: '', coords: coordsCercaDeMi() }],
                    })
                  }
                  style={{ alignSelf: 'flex-start' }}
                >
                  + Agregar ubicación
                </button>
              </div>
              <div className="vt-form-actions">
                <button type="button" className="vt-btn-cancel" onClick={() => setEditInstReq(null)} disabled={submittingReq}>
                  Cancelar
                </button>
                <button type="submit" className="vt-btn-submit" disabled={submittingReq}>
                  {submittingReq ? 'Enviando solicitud…' : 'Enviar solicitud al Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteReqTarget && (
        <div
          className="vt-overlay cartera-req-overlay"
          onClick={() => { if (!submittingRef.current) setDeleteReqTarget(null) }}
        >
          <div className="vt-modal vt-modal--sm" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="vt-modal-head">
              <h3>Solicitar eliminación de cartera</h3>
              <button
                className="vt-modal-close"
                onClick={() => { if (!submittingRef.current) setDeleteReqTarget(null) }}
                aria-label="Cerrar"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={enviarSolicitudBaja} className="vt-form" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="cartera-req-notice">
                <strong>{resumenAsignado(deleteReqTarget)}</strong> no se eliminará todavía. Se enviará una petición al administrador para que apruebe o rechace la baja.
              </div>
              <label>
                Motivo de la eliminación <span style={reqLabelStyle}>* obligatorio</span>
                <textarea
                  required
                  value={deleteMotivo}
                  onChange={(e) => setDeleteMotivo(e.target.value)}
                  placeholder="Ej. El médico ya no ejerce en esta ciudad / Registro duplicado..."
                />
              </label>
              <div className="vt-form-actions">
                <button type="button" className="vt-btn-cancel" onClick={() => setDeleteReqTarget(null)} disabled={submittingReq}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="vt-btn vt-btn--eliminar"
                  style={{ height: 36, padding: '0 16px', borderRadius: 8, fontSize: 12, fontWeight: 700 }}
                  disabled={submittingReq}
                >
                  {submittingReq ? 'Enviando…' : 'Enviar solicitud de baja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )

  const bellIcon = (
    <button className="icon-btn notification-btn" aria-label="Notificaciones" onClick={() => onNavigate('notificaciones')}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 8a6 6 0 0 1 12 0c0 7-6 11-6 11s-6-4-6-11" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {notifNuevas > 0 && <span className="cartera-notif-dot" />}
    </button>
  )

  // ---------------------------------------------------------------------------
  // Vista de Lectura Ampliada + Botones de Solicitud de Edición / Eliminación
  // ---------------------------------------------------------------------------
  if (selected) {
    const solPendiente = pendienteDe(selected)

    const bloqueAccionesDetalle = solPendiente ? (
      <div className="cartera-pending-notice">
        <strong>⏳ Solicitud de {solPendiente.accion === 'editar' ? 'edición' : 'eliminación'} en revisión</strong>
        <br />
        Enviada el {new Date(solPendiente.created_at).toLocaleDateString('es-BO')}. Recibirás una notificación cuando el administrador la apruebe o rechace.
      </div>
    ) : (
      <div className="cartera-detail-actions">
        <button
          type="button"
          className="cartera-req-btn cartera-req-btn--edit"
          onClick={() => iniciarSolicitudEdicion(selected)}
          disabled={loadingForm}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
          </svg>
          Editar (solicitar)
        </button>
        <button
          type="button"
          className="cartera-req-btn cartera-req-btn--delete"
          onClick={() => iniciarSolicitudBaja(selected)}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          </svg>
          Eliminar (solicitar)
        </button>
      </div>
    )

    if (selected.tipo === 'institucion') {
      const inst = selected.institucionRaw
      const ubicaciones = normalizeUbicaciones(inst?.direccion)
      const activa = inst?.status !== false

      return (
        <div className="cartera-page">
          <header className="cartera-header">
            <button className="cartera-back-btn" onClick={cerrarLecturaAmpliada}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
              Volver
            </button>
            <h1 className="header-title">Detalle de institución</h1>
            {bellIcon}
          </header>

          <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

          <div className="cartera-content cartera-content--detail">
            {detalleLoading ? (
              <div className="cartera-detail-loading">Cargando información de la institución…</div>
            ) : (
              <>
                <div className="cartera-detail-banner">
                  <p className="cartera-detail-sub">Mi Cartera · Lectura ampliada</p>
                  <span className="cartera-readonly-pill">Cambios sujetos a aprobación</span>
                </div>

                <section className="cartera-detail-card">
                  <div className="cartera-detail-top">
                    <div>
                      <h2 className="cartera-detail-name">{inst?.nombre || selected.nombre}</h2>
                      <p className="cartera-detail-espec">{inst?.razon_social || 'Sin razón social registrada'}</p>
                      <p className="cartera-detail-inst">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M3 21h18" />
                          <path d="M5 21V7l7-4 7 4v14" />
                          <path d="M9 21v-5h6v5" />
                        </svg>
                        Asignada a {resumenNombre}
                      </p>
                    </div>
                    <span className={`cartera-status-badge ${activa ? 'cartera-status-badge--ok' : 'cartera-status-badge--off'}`}>
                      <i />
                      {activa ? 'Activa' : 'Inactiva'}
                    </span>
                  </div>

                  <div className="cartera-meta-grid">
                    <div className="cartera-meta-item">
                      <span>NIT</span>
                      <strong>{inst?.nit || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Tipo de contrato</span>
                      <strong>{inst?.tipo_contrato || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Ciudad</span>
                      <strong>{ciudadNombre(inst?.ciudad_id)}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Régimen</span>
                      <strong>{inst?.es_particular ? 'Particular' : 'No particular'}</strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Clasificación</span>
                      <strong><MiniClasificacion valor={inst?.clasificacion ?? 0} /></strong>
                    </div>
                    <div className="cartera-meta-item">
                      <span>Teléfono</span>
                      <strong>{inst?.telefono || '—'}</strong>
                    </div>
                    <div className="cartera-meta-item cartera-meta-full">
                      <span>Correo electrónico</span>
                      <strong>{inst?.correo || '—'}</strong>
                    </div>
                  </div>

                  {bloqueAccionesDetalle}
                </section>

                <section className="cartera-detail-card">
                  <h3 className="cartera-section-title">Ubicaciones registradas ({ubicaciones.length})</h3>
                  {ubicaciones.length === 0 ? (
                    <p className="cartera-detail-sub">Esta institución no tiene ubicaciones registradas.</p>
                  ) : (
                    <div className="cartera-ubi-list">
                      {ubicaciones.map((u, idx) => (
                        <div key={u.id || idx} className="cartera-ubi-item">
                          <span className="cartera-ubi-head">{idx + 1}. {u.direccion || 'Sin dirección'}</span>
                          {u.detalle && <p className="cartera-ubi-detail">{u.detalle}</p>}
                          {u.coords ? (
                            <>
                              <div className="cartera-ubi-map">
                                <MapContainer center={u.coords} zoom={14} scrollWheelZoom={false} zoomControl={false} style={{ height: 150, width: '100%' }}>
                                  <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OSM" />
                                  <Marker position={u.coords} />
                                </MapContainer>
                              </div>
                              <span className="cartera-ubi-coords">{u.coords[0].toFixed(4)}, {u.coords[1].toFixed(4)}</span>
                            </>
                          ) : (
                            <div className="cartera-ubi-nocoords">Sin coordenadas geocodificadas.</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          {modalesSolicitud}
          {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
        </div>
      )
    }

    // Lectura ampliada de Médico
    const m = detalleMedico?.medico
    const p = detalleMedico?.persona
    const nombre = m ? nombreMedico(p, resumenAsignado(selected)) : resumenAsignado(selected)
    const activo = m?.status !== false
    const ubicaciones = m ? ubicacionesDeMedico(m) : []
    const notasTexto = m ? descripcionDeMedico(m) : ''

    return (
      <div className="cartera-page">
        <header className="cartera-header">
          <button className="cartera-back-btn" onClick={cerrarLecturaAmpliada}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            Volver
          </button>
          <h1 className="header-title">Detalle del médico</h1>
          {bellIcon}
        </header>

        <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

        <div className="cartera-content cartera-content--detail">
          {detalleLoading || !m || !snapshot ? (
            <div className="cartera-detail-loading">Cargando lectura ampliada del médico…</div>
          ) : (
            <>
              <div className="cartera-detail-banner">
                <p className="cartera-detail-sub">Mi Cartera · Información real · {etiquetaMesCorta(mes)}</p>
                <span className="cartera-readonly-pill">Cambios sujetos a aprobación</span>
              </div>

              <section className="cartera-detail-card">
                <div className="cartera-detail-top">
                  <div>
                    <h2 className="cartera-detail-name">{nombre}</h2>
                    <p className="cartera-detail-espec">{especialidadPorMedico(snapshot, m)}</p>
                    <p className="cartera-detail-inst">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M3 21h18" />
                        <path d="M5 21V7l7-4 7 4v14" />
                        <path d="M9 21v-5h6v5" />
                      </svg>
                      {institucionDeMedico(m)}
                    </p>
                  </div>
                  <span className={`cartera-status-badge ${activo ? 'cartera-status-badge--ok' : 'cartera-status-badge--off'}`}>
                    <i />
                    {activo ? 'Activo' : 'Inactivo'}
                  </span>
                </div>

                <div className="cartera-meta-grid">
                  <div className="cartera-meta-item">
                    <span>Matrícula</span>
                    <strong>{m.matricula || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>C.I.</span>
                    <strong>{p?.ci || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Teléfono</span>
                    <strong>{p?.telefono || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Correo electrónico</span>
                    <strong>{p?.correo || '—'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Ciudad</span>
                    <strong>{ciudadNombre(p?.ciudad_id)}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Horario de atención</span>
                    <strong>{horarioDeMedico(m)}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Modalidad</span>
                    <strong>{m.es_particular ? 'Particular' : 'No particular'}</strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Clasificación</span>
                    <strong><MiniClasificacion valor={m.clasificacion ?? 0} /></strong>
                  </div>
                  <div className="cartera-meta-item">
                    <span>Visitador asignado</span>
                    <strong>{nombreVisitadorPorId(snapshot, m.visitador_id)}</strong>
                  </div>
                  <div className="cartera-meta-item cartera-meta-full">
                    <span>Dirección principal</span>
                    <strong>{direccionPrincipal(m)}</strong>
                  </div>
                  {notasTexto && (
                    <div className="cartera-meta-item cartera-meta-full">
                      <span>Descripción / Notas</span>
                      <strong>{notasTexto}</strong>
                    </div>
                  )}
                </div>

                {bloqueAccionesDetalle}
              </section>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Ubicaciones de atención ({ubicaciones.length})</h3>
                {ubicaciones.length === 0 ? (
                  <p className="cartera-detail-sub">Este médico no tiene ubicaciones registradas.</p>
                ) : (
                  <div className="cartera-ubi-list">
                    {ubicaciones.map((u, idx) => (
                      <div key={u.id || idx} className="cartera-ubi-item">
                        <span className="cartera-ubi-head">{idx + 1}. {u.direccion || 'Sin dirección'}</span>
                        {u.detalle && <p className="cartera-ubi-detail">{u.detalle}</p>}
                        {u.coords ? (
                          <>
                            <div className="cartera-ubi-map">
                              <MapContainer center={u.coords} zoom={14} scrollWheelZoom={false} zoomControl={false} style={{ height: 150, width: '100%' }}>
                                <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="© OSM" />
                                <Marker position={u.coords} />
                              </MapContainer>
                            </div>
                            <span className="cartera-ubi-coords">{u.coords[0].toFixed(4)}, {u.coords[1].toFixed(4)}</span>
                          </>
                        ) : (
                          <div className="cartera-ubi-nocoords">Sin coordenadas geocodificadas.</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="cartera-stats-head">
                <h3>Estadísticas del mes</h3>
                <label className="cartera-month-select">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                  <select value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mes">
                    {MESES.map((x) => (
                      <option key={x.key} value={x.key}>{x.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="cartera-kpis">
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Cantidad de ítems vendidos</span><i /></div>
                  <strong>{formatEntero(metrica?.papeletas ?? 0)}</strong>
                  <small>Ítems en órdenes de venta</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>N.° de ventas</span><i /></div>
                  <strong>{formatEntero(metrica?.ventas ?? 0)}</strong>
                  <small>Órdenes de venta</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Frecuencia de visitas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.visitas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.visitas ?? 0)} visitas en el mes</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Ingresos</span><i /></div>
                  <strong>{formatMoney(metrica?.ingresos ?? 0)}</strong>
                  <small>Microservicio de ventas</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Frecuencia de ventas</span><i /></div>
                  <strong>{frecuenciaSemanal(metrica?.ventas ?? 0)}</strong>
                  <small>{formatEntero(metrica?.ventas ?? 0)} ventas en el mes</small>
                </div>
                <div className="cartera-kpi">
                  <div className="cartera-kpi-head"><span>Pacientes enviados</span><i /></div>
                  <strong>{formatEntero(metrica?.pacientes ?? 0)}</strong>
                  <small>Pacientes únicos</small>
                </div>
              </div>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Evolución de ingresos</h3>
                <ColumnChart
                  data={(metrica?.porSemana ?? []).map((x) => ({ label: x.label, value: x.ingresos }))}
                  formatValue={(n) => formatMoney(n)}
                  height={200}
                  color="#0e9a9e"
                />
                <p className="cartera-chart-foot">Ingresos del período · Total del mes: {formatMoney(metrica?.ingresos ?? 0)}</p>
              </section>

              <section className="cartera-detail-card">
                <h3 className="cartera-section-title">Última visita</h3>
                {ultima ? (
                  <div className="cartera-last-row">
                    <span className="cartera-last-icon">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="3" y="4" width="18" height="18" rx="2" />
                        <path d="M16 2v4M8 2v4M3 10h18" />
                      </svg>
                    </span>
                    <div>
                      <strong>{fechaHoraCorta(ultima)}</strong>
                      <span>{nombreVisitadorPorId(snapshot, ultima.id_visitador)} · Completada</span>
                    </div>
                  </div>
                ) : (
                  <p className="cartera-detail-sub">Este médico todavía no tiene visitas realizadas.</p>
                )}
              </section>
            </>
          )}
        </div>

        {modalesSolicitud}
        {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    )
  }

  // ---------------------------------------------------------------------------
  // Listado de Mi Cartera
  // ---------------------------------------------------------------------------
  return (
    <div className="cartera-page">
      <header className="cartera-header">
        <button className="icon-btn" aria-label="Menú" onClick={() => setMenuOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <h1 className="header-title">Mi Cartera</h1>
        {bellIcon}
      </header>

      <SidebarMenu open={menuOpen} onClose={() => setMenuOpen(false)} onNavigate={onNavigate as never} currentView={currentView as never} onLogout={onLogout} />

      <div className="cartera-content">
        <div className="cartera-intro">
          <h2>Médicos e instituciones asignados a ti</h2>
          <p>
            {conteos.medicos} médicos · {conteos.instituciones} instituciones · <strong>{resumenNombre}</strong>
          </p>
          <span className="cartera-readonly-pill">Edición y baja mediante solicitud al Admin</span>
          {(loading || loadingForm) && <p style={{ fontSize: 11, color: '#2d9c9c', marginTop: 6 }}>Cargando...</p>}
        </div>

        <div className="cartera-search-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            className="cartera-search-input"
            placeholder="Buscar médico, especialidad, institución o dirección..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="cartera-filters" role="tablist" aria-label="Filtrar cartera">
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'todos' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('todos')}
          >
            Todos ({entradas.length})
          </button>
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'medico' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('medico')}
          >
            Médicos ({conteos.medicos})
          </button>
          <button
            type="button"
            className={`cartera-filter-chip ${filtroTipo === 'institucion' ? 'active' : ''}`}
            onClick={() => setFiltroTipo('institucion')}
          >
            Instituciones ({conteos.instituciones})
          </button>
        </div>

        <ul className="cartera-list">
          {filtered.map((e) => {
            const solPend = pendienteDe(e)
            return (
              <li
                key={`${e.tipo}-${e.id}`}
                className="cartera-card"
                onClick={() => abrirLecturaAmpliada(e)}
                role="button"
                tabIndex={0}
                onKeyDown={(ev) => ev.key === 'Enter' && abrirLecturaAmpliada(e)}
              >
                <div className="cartera-info">
                  <div className="cartera-title-row">
                    <span className="cartera-nombre">{resumenAsignado(e)}</span>
                    <span className={`cartera-tipo ${e.tipo === 'institucion' ? 'cartera-tipo--institucion' : ''}`}>
                      {e.tipo === 'medico' ? 'Médico' : 'Institución'}
                    </span>
                  </div>
                  <span className="cartera-esp">{e.subtitulo}</span>
                  <span className="cartera-hosp">
                    <span className="cartera-dot" />
                    {e.ubicacion}
                  </span>
                </div>
                <div className="cartera-card-right">
                  {solPend ? (
                    <span className="cartera-pending-pill">
                      ⏳ {solPend.accion === 'editar' ? 'Edición pendiente' : 'Baja pendiente'}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="cartera-req-btn cartera-req-btn--edit"
                        onClick={(ev) => {
                          ev.stopPropagation()
                          iniciarSolicitudEdicion(e)
                        }}
                        title="Solicitar edición al administrador"
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                          <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                        </svg>
                        Editar
                      </button>
                      <button
                        type="button"
                        className="cartera-req-btn cartera-req-btn--delete"
                        onClick={(ev) => {
                          ev.stopPropagation()
                          iniciarSolicitudBaja(e)
                        }}
                        title="Solicitar eliminación al administrador"
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                        </svg>
                        Eliminar
                      </button>
                    </>
                  )}
                  <span className="cartera-chevron">›</span>
                </div>
              </li>
            )
          })}
        </ul>

        {!loading && filtered.length === 0 && (
          <p className="cartera-empty">
            {entradas.length === 0
              ? `No tienes médicos ni instituciones asignados${usuario ? ` (${resumenNombre})` : ''}`
              : 'Sin resultados en tu cartera.'}
          </p>
        )}

        {modalesSolicitud}
        {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    </div>
  )
}
