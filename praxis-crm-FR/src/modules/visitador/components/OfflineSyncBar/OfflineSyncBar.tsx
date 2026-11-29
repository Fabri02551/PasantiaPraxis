import { useEffect, useState, useCallback } from 'react'
import {
  leerOutbox,
  sincronizarVisitasPendientes,
  EVENTO_OFFLINE_CAMBIO,
  EVENTO_OFFLINE_SYNCED,
} from '../../lib/offlineVisitas'

interface Props {
  onSyncedToast?: (sincronizadas: number, pendientes: number) => void
}

export const OfflineSyncBar: React.FC<Props> = ({ onSyncedToast }) => {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [pendientes, setPendientes] = useState<number>(() => leerOutbox().length)
  const [sincronizando, setSincronizando] = useState(false)

  const refrescarCola = useCallback(() => {
    setPendientes(leerOutbox().length)
  }, [])

  const intentarSync = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    if (leerOutbox().length === 0) {
      setPendientes(0)
      return
    }
    setSincronizando(true)
    try {
      await sincronizarVisitasPendientes()
    } finally {
      setSincronizando(false)
      setPendientes(leerOutbox().length)
    }
  }, [])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      intentarSync()
    }
    const onOffline = () => {
      setOnline(false)
      refrescarCola()
    }
    const onVisibilidad = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        intentarSync()
      }
    }
    const onSynced = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sincronizadas: number; pendientes: number }>).detail
      refrescarCola()
      if (detail && detail.sincronizadas > 0 && onSyncedToast) {
        onSyncedToast(detail.sincronizadas, detail.pendientes)
      }
    }

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener(EVENTO_OFFLINE_CAMBIO, refrescarCola)
    window.addEventListener(EVENTO_OFFLINE_SYNCED, onSynced)
    document.addEventListener('visibilitychange', onVisibilidad)

    // Si inicia online y quedaron visitas pendientes de una sesión previa, subirlas ya
    if (navigator.onLine && leerOutbox().length > 0) {
      intentarSync()
    }

    const timer = window.setInterval(() => {
      if (navigator.onLine && leerOutbox().length > 0) {
        intentarSync()
      }
    }, 20_000)

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener(EVENTO_OFFLINE_CAMBIO, refrescarCola)
      window.removeEventListener(EVENTO_OFFLINE_SYNCED, onSynced)
      document.removeEventListener('visibilitychange', onVisibilidad)
      window.clearInterval(timer)
    }
  }, [intentarSync, refrescarCola, onSyncedToast])

  if (online && pendientes === 0 && !sincronizando) return null

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        background: !online ? '#92400e' : sincronizando ? '#1b7878' : '#b45309',
        color: '#fff',
        fontSize: 12,
        fontWeight: 600,
        padding: '7px 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        flexWrap: 'wrap',
        zIndex: 1200,
      }}
    >
      <span>
        {!online ? (
          <>
            📡 Sin internet · Modo offline activo (visitas de la semana en caché)
            {pendientes > 0
              ? ` · ${pendientes} visita(s) guardada(s) listas para subir al reconectar`
              : ''}
          </>
        ) : sincronizando ? (
          <>🔄 Conexión restablecida · Subiendo {pendientes} visita(s) guardada(s) en caché…</>
        ) : (
          <>⏳ {pendientes} visita(s) en caché pendientes de sincronizar con el servidor</>
        )}
      </span>

      {online && pendientes > 0 && !sincronizando && (
        <button
          type="button"
          onClick={intentarSync}
          style={{
            background: '#fff',
            color: '#1B2A4E',
            border: 'none',
            borderRadius: 6,
            padding: '4px 10px',
            fontSize: 11,
            fontWeight: 800,
            cursor: 'pointer',
          }}
        >
          Sincronizar ahora
        </button>
      )}
    </div>
  )
}
