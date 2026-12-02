import { lazy, Suspense, useEffect, useState, useCallback } from 'react'
import { storage } from './modules/core/lib/storage'
import { Toast } from './modules/core/components/Toast/Toast'
import { AutoUpdater } from './modules/core/components/AutoUpdater/AutoUpdater'
import { OfflineSyncBar } from './modules/visitador/components/OfflineSyncBar/OfflineSyncBar'
import { leerOutbox } from './modules/visitador/lib/offlineVisitas'
// Vistas críticas (auth + flujo offline del visitador: Ruta del Día, Calendario y Completar Visita)
// se mantienen en el bundle principal para garantizar operación 100% sin conexión.
import { LoginForm } from './modules/auth/views/Login/Login'
import { ForgotPasswordView } from './modules/auth/views/ForgotPassword/ForgotPassword'
import { ResetPasswordView } from './modules/auth/views/ResetPassword/ResetPassword'
import { VisitadorHome } from './modules/visitador/views/Home/Home'
import { CalendarView } from './modules/visitador/views/Calendar/Calendar'
import { CompletarVisitaView, type VisitaACompletar } from './modules/visitador/views/CompletarVisita/CompletarVisita'
import type { AdminView } from './modules/admin/components/AdminSidebar/AdminSidebar'

// Vistas pesadas o de administración: carga diferida por chunk para acelerar arranque inicial
const VisitRegistrationView = lazy(() =>
  import('./modules/visitador/views/VisitRegistration/VisitRegistration').then((m) => ({ default: m.VisitRegistrationView })),
)
const ProfileView = lazy(() =>
  import('./modules/visitador/views/Profile/Profile').then((m) => ({ default: m.ProfileView })),
)
const NotificationsView = lazy(() =>
  import('./modules/visitador/views/Notifications/Notifications').then((m) => ({ default: m.NotificationsView })),
)
const MedicosView = lazy(() =>
  import('./modules/visitador/views/Medicos/Medicos').then((m) => ({ default: m.MedicosView })),
)
const InstitucionesView = lazy(() =>
  import('./modules/visitador/views/Instituciones/Instituciones').then((m) => ({ default: m.InstitucionesView })),
)
const VisitadorComentariosView = lazy(() =>
  import('./modules/visitador/views/Comentarios/Comentarios').then((m) => ({ default: m.VisitadorComentariosView })),
)
const PlanificadorView = lazy(() =>
  import('./modules/visitador/views/Planificador/Planificador').then((m) => ({ default: m.PlanificadorView })),
)
const PlanificadorAnualVisitadorView = lazy(() =>
  import('./modules/visitador/views/PlanificadorAnual/PlanificadorAnual').then((m) => ({ default: m.PlanificadorAnualVisitadorView })),
)
const HistorialView = lazy(() =>
  import('./modules/visitador/views/Historial/Historial').then((m) => ({ default: m.HistorialView })),
)
const CarteraView = lazy(() =>
  import('./modules/visitador/views/Cartera/Cartera').then((m) => ({ default: m.CarteraView })),
)

const AdminDashboard = lazy(() =>
  import('./modules/admin/views/Dashboard/Dashboard').then((m) => ({ default: m.AdminDashboard })),
)
const VisitadoresView = lazy(() =>
  import('./modules/admin/views/Visitadores/Visitadores').then((m) => ({ default: m.VisitadoresView })),
)
const AdministradoresView = lazy(() =>
  import('./modules/admin/views/Administradores/Administradores').then((m) => ({ default: m.AdministradoresView })),
)
const GraficosView = lazy(() =>
  import('./modules/admin/views/Graficos/Graficos').then((m) => ({ default: m.GraficosView })),
)
const VentasView = lazy(() =>
  import('./modules/admin/views/Ventas/Ventas').then((m) => ({ default: m.VentasView })),
)
const LaboratoriosView = lazy(() =>
  import('./modules/admin/views/Laboratorios/Laboratorios').then((m) => ({ default: m.LaboratoriosView })),
)
const CalendarAdminView = lazy(() =>
  import('./modules/admin/views/CalendarAdmin/CalendarAdmin').then((m) => ({ default: m.CalendarAdminView })),
)
const InstitucionesAdminView = lazy(() =>
  import('./modules/admin/views/Instituciones/Instituciones').then((m) => ({ default: m.InstitucionesView })),
)
const MedicosAdminView = lazy(() =>
  import('./modules/admin/views/MedicosAdmin/MedicosAdmin').then((m) => ({ default: m.MedicosAdminView })),
)
const VisitasAdminView = lazy(() =>
  import('./modules/admin/views/VisitasAdmin/VisitasAdmin').then((m) => ({ default: m.VisitasAdminView })),
)
const EspecialidadesView = lazy(() =>
  import('./modules/admin/views/Especialidades/Especialidades').then((m) => ({ default: m.EspecialidadesView })),
)
const AdminComentariosView = lazy(() =>
  import('./modules/admin/views/Comentarios/AdminComentarios').then((m) => ({ default: m.AdminComentariosView })),
)
const CarteraAdminView = lazy(() =>
  import('./modules/admin/views/CarteraAdmin/CarteraAdmin').then((m) => ({ default: m.CarteraAdminView })),
)
const ReportesView = lazy(() =>
  import('./modules/admin/views/Reportes/Reportes').then((m) => ({ default: m.ReportesView })),
)

const ViewLoadingFallback = () => (
  <div
    style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#f4f6f9',
      color: '#6b7a99',
      fontSize: 14,
      fontWeight: 600,
    }}
  >
    Cargando vista…
  </div>
)

type View =
  | 'login'
  | 'forgot-password'
  | 'reset-password'
  | 'home'
  | 'registro'
  | 'calendario'
  | 'planificador'
  | 'planificador-anual'
  | 'perfil'
  | 'notificaciones'
  | 'medicos'
  | 'instituciones'
  | 'comentarios'
  | 'historial'
  | 'cartera'
  | 'completar-visita'
  | AdminView

function App() {
  const [view, setView] = useState<View>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (params.get('token')) return 'reset-password'
    }
    const role = storage.getRole()
    const token = storage.getToken()
    if (token && role === 'admin') return 'admin-dashboard'
    if (token && role === 'visitador') return 'home'
    return 'login'
  })
  const [pendingVisita, setPendingVisita] = useState<VisitaACompletar | null>(null)
  const [sessionToast, setSessionToast] = useState<{ msg: string; type: 'success' | 'error' | 'info' } | null>(null)

  const handleNavigate = (v: View) => setView(v)
  const handleLogout = () => {
    const enCola = leerOutbox().length
    if (enCola > 0) {
      const ok = window.confirm(
        `Tienes ${enCola} visita(s) completada(s) sin conexión pendientes de subir. Si cierras sesión deberás volver a iniciar sesión con internet para que se sincronicen. ¿Deseas salir?`,
      )
      if (!ok) return
    }
    storage.clear()
    setPendingVisita(null)
    setView('login')
  }
  const handleSyncedToast = useCallback((sincronizadas: number, pendientes: number) => {
    const extra = pendientes > 0 ? ` (${pendientes} aún pendiente(s))` : ''
    setSessionToast({
      msg: `Sincronización completada: ${sincronizadas} visita(s) subida(s) al servidor${extra}`,
      type: 'success',
    })
    setTimeout(() => setSessionToast(null), 4500)
  }, [])
  const handleLogin = (role: 'admin' | 'visitador') => {
    setSessionToast({ msg: `Sesión iniciada`, type: 'success' })
    setTimeout(() => setSessionToast(null), 3500)
    if (role === 'admin') setView('admin-dashboard')
    else setView('home')
  }
  const handleCompletarVisita = (visita: VisitaACompletar) => {
    setPendingVisita(visita)
    setView('completar-visita')
  }

  // La ubicación se pide UNA vez por sesión: al entrar al home (tras el login o
  // al restaurar la sesión). El permiso del navegador ya está concedido de la
  // primera vez, así que en los accesos siguientes no vuelve a preguntar: la
  // lectura se refresca en silencio y se guarda en storage. De ahí la leen el
  // mapa del inicio (pin "usted está aquí") y el alta de médicos (ubicación
  // nueva nacida cerca de quien la crea).
  useEffect(() => {
    if (view !== 'home') return
    if (!('geolocation' in navigator)) return
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const esFinita = (n: number) => Number.isFinite(n)
        if (!esFinita(pos.coords.latitude) || !esFinita(pos.coords.longitude)) return
        storage.setUbicacion({
          latitud: pos.coords.latitude,
          longitud: pos.coords.longitude,
          precisionM: esFinita(pos.coords.accuracy) ? pos.coords.accuracy : null,
          tomadaEn: new Date(pos.timestamp).toISOString(),
        })
      },
      () => {
        /* sin permiso o sin señal: se sigue sin ubicación guardada */
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    )
  }, [view])

  let content: React.ReactNode
  if (view === 'login') {
    content = <LoginForm logoSrc="/praxis-logo.png" onLogin={handleLogin} onForgot={() => setView('forgot-password')} />
  } else if (view === 'forgot-password') {
    content = <ForgotPasswordView onBack={() => setView('login')} />
  } else if (view === 'reset-password') {
    content = <ResetPasswordView onBack={() => setView('login')} />
  } else if (view === 'admin-dashboard') {
    content = <AdminDashboard currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-visitadores') {
    content = <VisitadoresView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-administradores') {
    content = <AdministradoresView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-graficos') {
    content = <GraficosView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-ventas') {
    content = <VentasView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-calendario') {
    content = <CalendarAdminView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-laboratorios') {
    content = <LaboratoriosView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-instituciones') {
    content = <InstitucionesAdminView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-medicos') {
    content = <MedicosAdminView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-visitas') {
    content = <VisitasAdminView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-especialidades') {
    content = <EspecialidadesView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-comentarios') {
    content = <AdminComentariosView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-cartera') {
    content = <CarteraAdminView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'admin-reportes') {
    content = <ReportesView currentView={view} onNavigate={handleNavigate} onLogout={handleLogout} />
  } else if (view === 'home') {
    content = <VisitadorHome onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} onCompletar={handleCompletarVisita} />
  } else if (view === 'registro') {
    content = <VisitRegistrationView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'calendario') {
    content = <CalendarView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} onCompletar={handleCompletarVisita} />
  } else if (view === 'perfil') {
    content = <ProfileView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'notificaciones') {
    content = <NotificationsView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'medicos') {
    content = <MedicosView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} onCompletar={handleCompletarVisita} />
  } else if (view === 'instituciones') {
    content = <InstitucionesView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'comentarios') {
    content = <VisitadorComentariosView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'historial') {
    content = <HistorialView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'cartera') {
    content = <CarteraView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'completar-visita') {
    content = <CompletarVisitaView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} visita={pendingVisita} />
  } else if (view === 'planificador') {
    content = <PlanificadorView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else if (view === 'planificador-anual') {
    content = <PlanificadorAnualVisitadorView onNavigate={handleNavigate} currentView={view} onLogout={handleLogout} />
  } else {
    const isAdmin = view.startsWith('admin-')
    content = (
      <div style={{ minHeight: '100vh', background: '#f4f6f9' }}>
        <header style={{ height: 56, background: '#1B2A4E', color: '#fff', display: 'flex', alignItems: 'center', padding: '0 16px', gap: 12 }}>
          <button onClick={() => setView(isAdmin ? 'admin-dashboard' : 'home')} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer' }}>←</button>
          <span style={{ fontWeight: 600 }}>{isAdmin ? 'Admin' : 'Planificador'}</span>
        </header>
        <div style={{ maxWidth: 560, margin: '0 auto', padding: 24, textAlign: 'center', color: '#1B2A4E' }}>
          <h2>{isAdmin ? 'Vista Admin en construcción' : 'Planificador'}</h2>
          <p style={{ color: '#6b7a99' }}>Vista en construcción</p>
          <button onClick={() => setView(isAdmin ? 'admin-dashboard' : 'home')} style={{ marginTop: 16, background: '#F9B233', color: '#fff', border: 'none', padding: '10px 18px', borderRadius: 8, cursor: 'pointer', fontWeight: 600 }}>
            Volver
          </button>
        </div>
      </div>
    )
  }

  const esVistaVisitador =
    view !== 'login' &&
    view !== 'forgot-password' &&
    view !== 'reset-password' &&
    !view.startsWith('admin-')

  return (
    <>
      <AutoUpdater />
      {esVistaVisitador && <OfflineSyncBar onSyncedToast={handleSyncedToast} />}
      {sessionToast && <Toast message={sessionToast.msg} type={sessionToast.type} onClose={() => setSessionToast(null)} />}
      <Suspense fallback={<ViewLoadingFallback />}>{content}</Suspense>
    </>
  )
}

export default App
