import { useCallback, useEffect, useState } from 'react'
import {
  SOLICITUDES_UPDATED_EVENT,
  solicitudService,
  type SolicitudCarteraBE,
} from '../../../core/services/solicitud.service'
import { SolicitudReviewModal } from '../SolicitudReviewModal/SolicitudReviewModal'
import { Toast } from '../../../core/components/Toast/Toast'
import './AdminHeader.css'

interface Props {
  title?: string
  onNavigateNotifications?: () => void
  searchValue?: string
  onSearchChange?: (v: string) => void
  searchPlaceholder?: string
  onMenu?: () => void
}

function formatFechaActual(date: Date) {
  const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
  return `${dias[date.getDay()]}, ${date.getDate()} ${meses[date.getMonth()]}`
}

function cuantoDesdeISO(iso: string): string {
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return ''
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000))
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `hace ${h} h`
  return `hace ${Math.round(h / 24)} d`
}

function NotifIcon({ variant }: { variant: 'info' | 'clock' | 'alert' }) {
  if (variant === 'info')
    return (
      <div className="admin-notif-icon admin-notif-icon--info">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d9c9c" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      </div>
    )
  if (variant === 'clock')
    return (
      <div className="admin-notif-icon admin-notif-icon--clock">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#d48b00" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
      </div>
    )
  return (
    <div className="admin-notif-icon admin-notif-icon--alert">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e35d5d" strokeWidth="2">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    </div>
  )
}

export const AdminHeader: React.FC<Props> = ({
  title = 'Panel de Control',
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Buscar visitas, técnicos, labs...',
  onMenu,
}) => {
  const [showNotif, setShowNotif] = useState(false)
  const [solicitudes, setSolicitudes] = useState<SolicitudCarteraBE[]>([])
  const [reviewing, setReviewing] = useState<SolicitudCarteraBE | null>(null)
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)
  const fechaTexto = formatFechaActual(new Date())

  const cargarSolicitudes = useCallback(async () => {
    try {
      const list = await solicitudService.listarAdmin()
      if (Array.isArray(list)) setSolicitudes(list)
    } catch {
      /* silencioso si expira sesión o no hay red */
    }
  }, [])

  useEffect(() => {
    cargarSolicitudes()
    const timer = setInterval(cargarSolicitudes, 30000)
    const onFocus = () => cargarSolicitudes()
    window.addEventListener('focus', onFocus)
    window.addEventListener(SOLICITUDES_UPDATED_EVENT, cargarSolicitudes)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener(SOLICITUDES_UPDATED_EVENT, cargarSolicitudes)
    }
  }, [cargarSolicitudes])

  const pendientesCount = solicitudes.filter((s) => s.estado === 'pendiente').length

  const toggleNotif = () => {
    const next = !showNotif
    setShowNotif(next)
    if (next) cargarSolicitudes()
  }

  return (
    <header className="admin-header">
      <div className="admin-header-left">
        {onMenu && (
          <button className="admin-menu-btn" onClick={onMenu} aria-label="Abrir menú">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
          </button>
        )}
        <h1 className="admin-header-title">{title}</h1>
      </div>

      <div className="admin-header-right">
        <div className="admin-search-wrap">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7e8aa6" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20L16 16" />
          </svg>
          <input
            className="admin-search-input"
            placeholder={searchPlaceholder}
            value={searchValue ?? ''}
            onChange={(e) => onSearchChange?.(e.target.value)}
          />
        </div>

        <button className="admin-icon-btn" onClick={toggleNotif} aria-label="Notificaciones">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1B2A4E" strokeWidth="1.8">
            <path d="M6 13c0 3-2 4-2 4h16s-2-1-2-4V9a6 6 0 0 0-12 0v4z" />
            <path d="M10 18a2 2 0 0 0 4 0" />
          </svg>
          {pendientesCount > 0 && (
            <span className="admin-notif-dot">{pendientesCount > 9 ? '9+' : pendientesCount}</span>
          )}
        </button>

        <span className="admin-header-sep" aria-hidden />

        <div className="admin-date-display">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2d9c9c" strokeWidth="1.8">
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M16 2v4M8 2v4M3 10h18" />
          </svg>
          <span>{fechaTexto}</span>
        </div>
      </div>

      {showNotif && (
        <div className="admin-notif-overlay" onClick={() => setShowNotif(false)}>
          <div
            className="admin-notif-popup"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Notificaciones"
          >
            <div className="admin-notif-popup-head">
              <h3>Notificaciones y Solicitudes</h3>
              <button
                className="admin-notif-close"
                onClick={() => setShowNotif(false)}
                aria-label="Cerrar notificaciones"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="admin-notif-inbox-head">
              <span className="admin-notif-inbox-title">Solicitudes de Cartera</span>
              <span className="admin-notif-badge">
                {pendientesCount} {pendientesCount === 1 ? 'Pendiente' : 'Pendientes'}
              </span>
            </div>

            {solicitudes.length === 0 ? (
              <p className="admin-notif-empty">
                No hay solicitudes de edición ni eliminación de cartera en este momento.
              </p>
            ) : (
              <ul className="admin-notif-list">
                {solicitudes.slice(0, 25).map((s) => {
                  const esPend = s.estado === 'pendiente'
                  const variant: 'info' | 'clock' | 'alert' = !esPend
                    ? s.estado === 'aprobada'
                      ? 'info'
                      : 'alert'
                    : s.accion === 'eliminar'
                      ? 'alert'
                      : 'clock'
                  const titulo = esPend
                    ? `Solicitud de ${s.accion === 'editar' ? 'edición' : 'baja'} · ${s.entidad_nombre}`
                    : `${s.estado === 'aprobada' ? '✓ Aprobada' : '✗ Rechazada'} · ${s.entidad_nombre}`

                  return (
                    <li
                      key={s.id}
                      className={`admin-notif-card admin-notif-card--clickable ${esPend ? 'admin-notif-card--new' : ''}`}
                      onClick={() => {
                        setShowNotif(false)
                        setReviewing(s)
                      }}
                    >
                      <NotifIcon variant={variant} />
                      <div className="admin-notif-text">
                        <div className="admin-notif-top">
                          <span className="admin-notif-title">{titulo}</span>
                          <span className="admin-notif-time">
                            {cuantoDesdeISO(s.resolved_at || s.created_at)}
                          </span>
                        </div>
                        <p className="admin-notif-desc">
                          Por <strong>{s.visitador_nombre || `Visitador #${s.visitador_id}`}</strong>
                          {s.motivo_visitador ? ` — "${s.motivo_visitador}"` : ''}
                        </p>
                        <span className="admin-notif-cta">
                          {esPend ? 'Revisar y decidir →' : 'Ver detalle →'}
                        </span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {reviewing && (
        <SolicitudReviewModal
          solicitud={reviewing}
          onClose={() => setReviewing(null)}
          onResolved={(res) => {
            cargarSolicitudes()
            setToast({
              msg:
                res.estado === 'aprobada'
                  ? `Solicitud aprobada ✓ Se aplicó en ${res.entidad_nombre}`
                  : `Solicitud rechazada · ${res.entidad_nombre}`,
              type: res.estado === 'aprobada' ? 'success' : 'info',
            })
            setTimeout(() => setToast(null), 4200)
          }}
        />
      )}

      {toast && <Toast message={toast.msg} type={toast.type} onClose={() => setToast(null)} />}
    </header>
  )
}
