import { useEffect, useState } from 'react'
import { UbicacionMapa } from '../../../core/components/UbicacionMapa/UbicacionMapa'
import { visitaService, type VisitaBE } from '../../../core/services/visita.service'
import {
  codigoVisita,
  coordsInstitucion,
  coordsPrincipales,
  destinoDeVisita,
  esRealizada,
  fechaCorta,
  fechaLargaDeVisita,
  formatMoney,
  horaCorta,
  institucionDeMedico,
  nombreInstitucion,
  nombreMedicoPorId,
  nombreVisitadorPorId,
  observacionesDeVisita,
  rangoHorarioVisita,
  resumenDeVisita,
  type AnalyticsSnapshot,
} from '../../../core/utils/analytics'
import './VisitaDetalleCard.css'

interface Props {
  snapshot: AnalyticsSnapshot
  visita: VisitaBE
}

const valor = (txt: string | null | undefined) => (txt && txt.trim() ? txt : '—')

/** Las firmas reales se guardan como data URL; datos viejos de prueba traen texto. */
const firmaVisible = (firma: string | null | undefined) =>
  !!firma && /^(data:image\/|https?:\/\/|blob:)/i.test(firma)

export const VisitaDetalleContenido: React.FC<Props> = ({ snapshot, visita }) => {
  const [firmaCargada, setFirmaCargada] = useState<string | null>(null)
  const realizada = esRealizada(visita)

  // Cuando la lista vino con `sin_firma=1` para acelerar la carga, pedimos el
  // detalle individual solo al abrir esta tarjeta para mostrar la firma digital.
  useEffect(() => {
    let cancelled = false
    setFirmaCargada(null)
    if (visita.firma || !realizada) return
    visitaService
      .getById(visita.id)
      .then((det) => {
        if (!cancelled && det?.firma) setFirmaCargada(det.firma)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [visita.id, visita.firma, realizada])

  const firmaActual = visita.firma || firmaCargada || ''
  const destino = destinoDeVisita(snapshot, visita)
  const resumen = resumenDeVisita(snapshot, visita)
  const obs = observacionesDeVisita(visita)
  const medico = visita.id_medico != null ? snapshot.medicos.get(visita.id_medico) : null

  const destinoCoords: [number, number] | null =
    visita.destino_latitud != null && visita.destino_longitud != null
      ? [Number(visita.destino_latitud), Number(visita.destino_longitud)]
      : visita.id_medico != null
        ? coordsPrincipales(medico)
        : coordsInstitucion(snapshot, visita.institucion_id)
  const visitadorCoords: [number, number] | null =
    visita.latitud != null && visita.longitud != null
      ? [Number(visita.latitud), Number(visita.longitud)]
      : null

  const sinEvidencia = !visitadorCoords || visita.sin_evidencia_ubicacion === true
  const ubicacionTexto = visita.destino_direccion || destino.direccion
  const cliente =
    visita.id_medico != null
      ? `${destino.nombre}${destino.subtitulo !== '—' ? ` · ${destino.subtitulo}` : ''}`
      : destino.nombre

  return (
    <div className="vd">
      <div className="vd-head">
        <div>
          <h2 className="vd-title">Registro de visita #{codigoVisita(visita)}</h2>
          <p className="vd-sub">
            {fechaLargaDeVisita(visita)} · {visita.extraordinaria ? 'Visita extraordinaria' : 'Visita presencial'}
          </p>
        </div>
        <div className="vd-status-group">
          {visita.extraordinaria && <span className="vd-badge vd-badge--extra">Extraordinaria</span>}
          <span className={`vd-badge ${realizada ? 'vd-badge--ok' : 'vd-badge--pending'}`}>
            <i />
            {realizada ? 'Completada' : 'Pendiente'}
          </span>
        </div>
      </div>

      <section className="vd-card vd-top">
        <div className="vd-top-main">
          <span className="vd-label">Médico / destino</span>
          <h3 className="vd-name">{destino.nombre}</h3>
          <p className="vd-muted">
            {destino.subtitulo} · {visita.id_medico != null ? institucionDeMedico(medico) : valor(ubicacionTexto)}
          </p>
          <div className="vd-quick">
            <div><span>Boletas</span><strong>{resumen.boletas}</strong></div>
            <div><span>Pacientes enviados</span><strong>{resumen.pacientes}</strong></div>
            <div><span>Ingresos</span><strong>{formatMoney(resumen.ingresos)}</strong></div>
          </div>
        </div>
        <div className="vd-top-meta">
          <div><span>Visitador responsable</span><strong>{nombreVisitadorPorId(snapshot, visita.id_visitador)}</strong></div>
          <div><span>Fecha</span><strong>{fechaCorta(visita)}</strong></div>
          <div><span>Hora / duración</span><strong>{rangoHorarioVisita(visita)}</strong></div>
          <div><span>Lugar</span><strong>{valor(ubicacionTexto)}</strong></div>
        </div>
      </section>

      <div className="vd-cols">
        <div className="vd-col">
          <section className="vd-card">
            <h4>Información de la visita</h4>
            <dl className="vd-dl">
              <dt>Cliente</dt>
              <dd>{cliente}</dd>
              <dt>Dirección</dt>
              <dd>{valor(ubicacionTexto)}</dd>
              <dt>Observaciones</dt>
              <dd>{valor(obs.observaciones)}</dd>
              <dt>Exigencias / acuerdos</dt>
              <dd>{valor(obs.exigencias)}</dd>
              {visita.satisfaccion != null && (
                <>
                  <dt>Satisfacción</dt>
                  <dd>{visita.satisfaccion}/5</dd>
                </>
              )}
            </dl>
          </section>

          <section className="vd-card">
            <h4>Documentos de respaldo</h4>
            <div className="vd-docs">
              <div className={`vd-doc ${firmaActual ? 'vd-doc--ok' : ''}`}>
                <span className="vd-doc-title">Firma digital del cliente</span>
                {firmaActual ? (
                  firmaVisible(firmaActual) ? (
                    <img src={firmaActual} alt="Firma digital del cliente" className="vd-firma" />
                  ) : (
                    <div className="vd-doc-signed">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0e9a9e" strokeWidth="2"><path d="M20 6L9 17l-5-5" /></svg>
                      <span>Firma registrada</span>
                    </div>
                  )
                ) : (
                  <div className="vd-doc-empty">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="1.6"><path d="M3 17c3-3 5 1 8-1s3-4 6-3 4 3 4 3" /><path d="M3 21h18" /></svg>
                    <span>Firma no adjunta</span>
                  </div>
                )}
              </div>
              <div className="vd-doc">
                <span className="vd-doc-title">Foto de respaldo</span>
                <div className="vd-doc-empty">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#8a9ab5" strokeWidth="1.6"><rect x="3" y="6" width="18" height="14" rx="2" /><circle cx="12" cy="13" r="3.4" /><path d="M8 6l1.4-2h5.2L16 6" /></svg>
                  <span>Foto no adjunta</span>
                </div>
              </div>
            </div>
            <p className="vd-note">El CRM guarda la firma digital de la visita. La fotografía de respaldo todavía no se captura desde la app.</p>
          </section>
        </div>

        <aside className="vd-col vd-col--aside">
          <section className="vd-card">
            <h4>Resultado comercial</h4>
            <p className="vd-aside-sub">Solo esta visita · {fechaCorta(visita)}</p>
            <div className="vd-result-row"><span>Boletas emitidas</span><strong>{resumen.boletas}</strong></div>
            <div className="vd-result-row"><span>Ventas realizadas</span><strong>{resumen.ventas}</strong></div>
            <div className="vd-result-row"><span>Pacientes enviados</span><strong>{resumen.pacientes}</strong></div>
            <div className="vd-income">
              <span>Ingresos de esta visita</span>
              <strong>{formatMoney(resumen.ingresos)}</strong>
              <small>{resumen.fuente === 'sales' ? 'Ventas del microservicio' : 'Estimación CRM'}</small>
            </div>
          </section>

          <section className="vd-card">
            <h4>Seguimiento acordado</h4>
            <div className="vd-result-row"><span>Responsable</span><strong>{nombreVisitadorPorId(snapshot, visita.id_visitador)}</strong></div>
            <div className="vd-result-row"><span>Próximo paso</span><strong>{obs.exigencias || 'Sin seguimiento registrado'}</strong></div>
          </section>

          <section className="vd-card">
            <h4>Evidencia de ubicación</h4>
            <p className="vd-aside-sub">Dónde se completó la visita</p>
            {sinEvidencia && (
              <div className="vd-warning">
                <strong>Sin GPS del visitador</strong>
                {visita.sin_evidencia_ubicacion
                  ? 'La visita se registró sin evidencia de ubicación.'
                  : 'Esta visita no tiene coordenadas del visitador.'}
              </div>
            )}
            <UbicacionMapa
              destino={destinoCoords}
              visitador={visitadorCoords}
              precisionM={visita.gps_precision_m ?? null}
              distanciaM={visita.distancia_destino_m ?? null}
              etiquetaDestino={destino.nombre}
              altura="200px"
            />
            <div className="vd-gps-meta">
              <span>GPS visitador: {visitadorCoords ? `${visitadorCoords[0].toFixed(5)}, ${visitadorCoords[1].toFixed(5)}` : 'no capturado'}</span>
              {visitadorCoords && visita.gps_precision_m != null && <span>Precisión: ±{Math.round(Number(visita.gps_precision_m))} m</span>}
              {visitadorCoords && visita.distancia_destino_m != null && <span>Distancia al destino: {Math.round(Number(visita.distancia_destino_m))} m</span>}
              {visita.ubicacion_destino_id && <span>Ubicación destino: {visita.ubicacion_destino_id}</span>}
            </div>
          </section>

          <section className="vd-card vd-card--mini">
            <h4>Registro</h4>
            <div className="vd-result-row"><span>Médico</span><strong>{nombreMedicoPorId(snapshot, visita.id_medico) !== '—' ? nombreMedicoPorId(snapshot, visita.id_medico) : destino.nombre}</strong></div>
            <div className="vd-result-row"><span>Hora de referencia</span><strong>{horaCorta(visita)}</strong></div>
            {visita.institucion_id != null && (
              <div className="vd-result-row"><span>Institución</span><strong>{nombreInstitucion(snapshot, visita.institucion_id)}</strong></div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
