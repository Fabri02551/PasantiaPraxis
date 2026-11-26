import { useEffect, useMemo, useRef, useState } from 'react'
import { medicoService, type MedicoBE } from '../../services/medico.service'
import { personaService, type Persona } from '../../services/persona.service'
import { especialidadService, type Especialidad } from '../../services/especialidad.service'
import { ciudadService, type Ciudad } from '../../services/ciudad.service'
import type { VisitadorBE } from '../../services/visitador.service'
import { ClasificacionPicker } from '../ClasificacionPicker/ClasificacionPicker'
import { MapPicker } from '../../../admin/components/MapPicker/MapPicker'
import { normalizeUbicaciones, type UbicacionMedico } from '../../utils/medicoDireccion'
import { storage } from '../../lib/storage'
import './MedicoFormModal.css'

export type MedicoFormInitial = {
  id?: number
  nombre: string
  primerApellido: string
  segundoApellido: string
  sexo: string
  matricula: string
  especialidadId: string
  telefono: string
  email: string
  ci: string
  ciudadId: string
  esParticular: boolean
  clasificacion: number
  descripcion: string
  ubicaciones: UbicacionMedico[]
  visitadorId?: string
  /** Notas JSONB originales: se preservan las claves que no edita el form. */
  notasExtra?: Record<string, unknown>
}

interface Props {
  mode: 'create' | 'edit'
  initial?: MedicoFormInitial
  /** Solo admin: permite asignar/reasignar el visitador. */
  visitadores?: VisitadorBE[]
  onClose: () => void
  onSaved: (id: number, mode: 'create' | 'edit') => void
}

const emptyLocation = (): UbicacionMedico => {
  const u = storage.getUbicacion()
  const coords: [number, number] | null =
    u && Number.isFinite(u.latitud) && Number.isFinite(u.longitud) ? [u.latitud, u.longitud] : null
  return { id: `u${Date.now()}`, direccion: '', detalle: '', coords }
}

const valoresIniciales = (initial?: MedicoFormInitial): MedicoFormInitial => ({
  nombre: initial?.nombre ?? '',
  primerApellido: initial?.primerApellido ?? '',
  segundoApellido: initial?.segundoApellido ?? '',
  sexo: initial?.sexo ?? '',
  matricula: initial?.matricula ?? '',
  especialidadId: initial?.especialidadId ?? '',
  telefono: initial?.telefono ?? '',
  email: initial?.email ?? '',
  ci: initial?.ci ?? '',
  ciudadId: initial?.ciudadId ?? '',
  esParticular: initial?.esParticular ?? true,
  clasificacion: initial?.clasificacion ?? 1,
  descripcion: initial?.descripcion ?? '',
  ubicaciones: initial?.ubicaciones?.length ? initial.ubicaciones : [emptyLocation()],
  visitadorId: initial?.visitadorId ?? '',
  notasExtra: initial?.notasExtra,
  id: initial?.id,
})

export function medicoFormDesde(
  medico: MedicoBE,
  persona: Persona | null | undefined,
  descripcion: string,
): MedicoFormInitial {
  const notasExtra =
    medico.notas && typeof medico.notas === 'object' && !Array.isArray(medico.notas)
      ? { ...(medico.notas as Record<string, unknown>) }
      : {}
  delete notasExtra.descripcion
  return {
    id: medico.persona_id,
    nombre: persona?.nombre ?? '',
    primerApellido: persona?.primer_apellido ?? '',
    segundoApellido: persona?.segundo_apellido ?? '',
    sexo: persona?.sexo ?? '',
    matricula: medico.matricula ?? '',
    especialidadId: medico.especialidad_id ? String(medico.especialidad_id) : '',
    telefono: persona?.telefono ?? '',
    email: persona?.correo ?? '',
    ci: persona?.ci ?? '',
    ciudadId: persona?.ciudad_id != null ? String(persona.ciudad_id) : '',
    esParticular: !!medico.es_particular,
    clasificacion: medico.clasificacion ?? 0,
    descripcion,
    ubicaciones: normalizeUbicaciones(medico.direccion),
    visitadorId: medico.visitador_id != null ? String(medico.visitador_id) : '',
    notasExtra,
  }
}

export const MedicoFormModal: React.FC<Props> = ({ mode, initial, visitadores, onClose, onSaved }) => {
  const [form, setForm] = useState<MedicoFormInitial>(() => valoresIniciales(initial))
  const [especialidades, setEspecialidades] = useState<Especialidad[]>([])
  const [ciudades, setCiudades] = useState<Ciudad[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savingRef = useRef(false)

  useEffect(() => {
    especialidadService.list().then((d) => setEspecialidades(Array.isArray(d) ? d : [])).catch(() => setEspecialidades([]))
    ciudadService.list().then((d) => setCiudades(Array.isArray(d) ? d.filter((c) => c.status !== false) : [])).catch(() => setCiudades([]))
  }, [])

  const titulo = mode === 'create' ? 'Nuevo Médico' : 'Editar Médico'
  const ubicacionesValidas = useMemo(
    () => form.ubicaciones.filter((u) => u.direccion.trim() || u.detalle.trim()),
    [form.ubicaciones],
  )

  const set = <K extends keyof MedicoFormInitial>(key: K, value: MedicoFormInitial[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const setUbicacion = (idx: number, cambios: Partial<UbicacionMedico>) => {
    setForm((prev) => ({
      ...prev,
      ubicaciones: prev.ubicaciones.map((u, i) => (i === idx ? { ...u, ...cambios } : u)),
    }))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingRef.current) return
    if (!form.nombre.trim() || !form.primerApellido.trim()) {
      setError('Nombre y primer apellido son obligatorios.')
      return
    }
    if (!form.matricula.trim()) {
      setError('La matrícula es obligatoria.')
      return
    }
    if (!form.especialidadId) {
      setError('La especialidad es obligatoria.')
      return
    }
    if (!form.sexo) {
      setError('El sexo es obligatorio.')
      return
    }

    const notasBase = form.notasExtra && typeof form.notasExtra === 'object' ? { ...form.notasExtra } : {}
    const notas = form.descripcion.trim()
      ? { ...notasBase, descripcion: form.descripcion.trim() }
      : Object.keys(notasBase).length > 0
        ? notasBase
        : undefined
    const visitadorId = form.visitadorId ? Number(form.visitadorId) : null
    const esAdmin = !!visitadores

    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      if (mode === 'create') {
        const created = await medicoService.create({
          matricula: form.matricula.trim(),
          especialidad_id: Number(form.especialidadId),
          visitador_id: esAdmin ? visitadorId : undefined,
          persona: {
            nombre: form.nombre.trim(),
            primer_apellido: form.primerApellido.trim(),
            segundo_apellido: form.segundoApellido.trim(),
            sexo: form.sexo,
            correo: form.email.trim(),
            telefono: form.telefono.trim(),
            ci: form.ci.trim(),
            ciudad_id: form.ciudadId ? Number(form.ciudadId) : null,
          },
          es_particular: form.esParticular,
          clasificacion: form.clasificacion,
          direccion: ubicacionesValidas,
          notas,
        })
        onSaved(created.persona_id, 'create')
      } else {
        const id = initial?.id
        if (!id) throw new Error('No se identificó el médico a editar.')
        await personaService.update(id, {
          nombre: form.nombre.trim(),
          primer_apellido: form.primerApellido.trim(),
          segundo_apellido: form.segundoApellido.trim(),
          sexo: form.sexo,
          correo: form.email.trim(),
          telefono: form.telefono.trim(),
          ci: form.ci.trim(),
          ciudad_id: form.ciudadId ? Number(form.ciudadId) : null,
        })
        await medicoService.update(id, {
          matricula: form.matricula.trim() || undefined,
          especialidad_id: Number(form.especialidadId),
          visitador_id: esAdmin ? visitadorId : undefined,
          es_particular: form.esParticular,
          clasificacion: form.clasificacion,
          direccion: ubicacionesValidas,
          notas,
        })
        onSaved(id, 'edit')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setError(msg)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const nombreCiudad = (id: number) => ciudades.find((c) => c.id === id)?.nombre ?? form.ciudadId

  return (
    <div className="mfm-overlay" onClick={() => !savingRef.current && onClose()}>
      <div className="mfm-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="mfm-head">
          <h3>{titulo}</h3>
          <button className="mfm-close" onClick={onClose} aria-label="Cerrar" disabled={saving}>×</button>
        </div>

        <form onSubmit={handleSubmit} className="mfm-form">
          {error && <div className="mfm-error" role="alert">{error}</div>}

          <label>Nombre <span className="mfm-req">* obligatorio</span>
            <input required value={form.nombre} onChange={(e) => set('nombre', e.target.value)} placeholder="Ej. Juan" />
          </label>
          <label>Primer apellido <span className="mfm-req">* obligatorio</span>
            <input required value={form.primerApellido} onChange={(e) => set('primerApellido', e.target.value)} placeholder="Ej. Pérez" />
          </label>
          <label>Segundo apellido <span className="mfm-opt">(opcional)</span>
            <input value={form.segundoApellido} onChange={(e) => set('segundoApellido', e.target.value)} placeholder="Ej. López" />
          </label>
          <label>Sexo <span className="mfm-req">* obligatorio</span>
            <select required value={form.sexo} onChange={(e) => set('sexo', e.target.value)}>
              <option value="">Seleccione sexo</option>
              <option value="masculino">Masculino</option>
              <option value="femenino">Femenino</option>
            </select>
          </label>
          <label>Matrícula <span className="mfm-req">* obligatorio</span>
            <input required value={form.matricula} onChange={(e) => set('matricula', e.target.value)} placeholder="Ej. MED-12345" />
          </label>
          <label>Especialidad <span className="mfm-req">* obligatorio</span>
            <select required value={form.especialidadId} onChange={(e) => set('especialidadId', e.target.value)}>
              <option value="">Seleccione especialidad</option>
              {especialidades.map((es) => (
                <option key={es.id} value={String(es.id)}>{es.nombre} ({es.codigo})</option>
              ))}
            </select>
          </label>
          <label>Teléfono <span className="mfm-opt">(opcional)</span>
            <input value={form.telefono} onChange={(e) => set('telefono', e.target.value)} placeholder="Ej. 0999999999" />
          </label>
          <label>Correo electrónico <span className="mfm-opt">(opcional)</span>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="ejemplo@correo.com" />
          </label>
          <label>CI <span className="mfm-opt">(opcional)</span>
            <input value={form.ci} onChange={(e) => set('ci', e.target.value)} placeholder="Ej. 1712345678" />
          </label>
          <label>Ciudad <span className="mfm-opt">(opcional)</span>
            <select value={form.ciudadId} onChange={(e) => set('ciudadId', e.target.value)}>
              <option value="">Seleccione ciudad</option>
              {ciudades.map((c) => <option key={c.id} value={String(c.id)}>{c.nombre}</option>)}
            </select>
          </label>

          {visitadores && (
            <label>Visitador asignado
              <select value={form.visitadorId} onChange={(e) => set('visitadorId', e.target.value)}>
                <option value="">Sin visitador asignado</option>
                {visitadores.map((v) => (
                  <option key={v.persona_id} value={String(v.persona_id)}>
                    {[v.nombre, v.primer_apellido, v.segundo_apellido].filter(Boolean).join(' ')}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="mfm-inline">
            <label className="mfm-check">
              <input type="checkbox" checked={form.esParticular} onChange={(e) => set('esParticular', e.target.checked)} />
              Particular
            </label>
            <div className="mfm-clasificacion">
              <ClasificacionPicker value={form.clasificacion} onChange={(v) => set('clasificacion', v)} />
            </div>
          </div>

          <label className="mfm-full">Descripción / Notas <span className="mfm-opt">(opcional)</span>
            <textarea value={form.descripcion} onChange={(e) => set('descripcion', e.target.value)} placeholder="Notas adicionales" />
          </label>

          <div className="mfm-ubicaciones">
            <span className="mfm-section-title">Ubicaciones de atención</span>
            {form.ubicaciones.map((u, idx) => (
              <div key={u.id} className="mfm-ubicacion">
                <div className="mfm-ubicacion-head">
                  <span>Ubicación {idx + 1}</span>
                  <button
                    type="button"
                    className="mfm-btn-ghost"
                    onClick={() => setForm({ ...form, ubicaciones: form.ubicaciones.filter((_, i) => i !== idx) })}
                    disabled={form.ubicaciones.length <= 1}
                  >
                    Quitar
                  </button>
                </div>
                <label>Dirección
                  <input value={u.direccion} onChange={(e) => setUbicacion(idx, { direccion: e.target.value })} placeholder={`Dirección ${idx + 1}`} />
                </label>
                <label>Detalle
                  <input value={u.detalle} onChange={(e) => setUbicacion(idx, { detalle: e.target.value })} placeholder="Ej. Consultorio 301" />
                </label>
                <p className="mfm-ubicacion-ciudad">Ciudad: {nombreCiudad(Number(form.ciudadId)) || 'Sin ciudad'}</p>
                <MapPicker coords={u.coords} onChange={(c) => setUbicacion(idx, { coords: c })} height={140} />
              </div>
            ))}
            <button
              type="button"
              className="mfm-btn-add"
              onClick={() => setForm({ ...form, ubicaciones: [...form.ubicaciones, emptyLocation()] })}
            >
              + Agregar ubicación
            </button>
          </div>

          <div className="mfm-actions">
            <button type="button" className="mfm-btn-cancel" onClick={onClose} disabled={saving}>Cancelar</button>
            <button type="submit" className="mfm-btn-save" disabled={saving}>
              {saving ? 'Guardando…' : mode === 'create' ? 'Registrar médico' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </div>
      {saving && (
        <div className="mfm-busy" role="status" aria-live="polite">
          <span className="mfm-spinner" />
          <span>Guardando…</span>
        </div>
      )}
    </div>
  )
}
