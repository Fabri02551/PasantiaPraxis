import { apiClient } from '../../core/lib/api'
import { storage } from '../../core/lib/storage'

export type LoginRequest = { email: string; password: string }
export type TokenResponse = { token: string; token_type: string; expires_in: number; role: string }
export type RegisterRequest = {
  email: string
  password: string
  role?: string
  nombre: string
  primer_apellido: string
  segundo_apellido?: string
  sexo?: string
  telefono?: string
  ci?: string
}

// Refleja ProfileResponse del backend (Api/internal/auth/models/auth.go).
// `nacimiento` llega como timestamp RFC3339 porque persona.nacimiento es DATE.
export type CurrentUser = {
  id: string
  persona_id: number | null
  email: string
  role: 'admin' | 'visitador'
  nombre: string
  primer_apellido: string
  segundo_apellido: string | null
  sexo: string
  correo: string
  telefono: string
  nacimiento: string | null
  ci: string
  created_at: string
}

// Cambio de contraseña del usuario autenticado. La confirmación se valida en
// el formulario: al backend solo le llegan la actual y la nueva.
export type ChangePasswordPayload = {
  password_actual: string
  password_nuevo: string
}

export type UpdateProfilePayload = {
  nombre: string
  primer_apellido: string
  segundo_apellido: string | null
  sexo: string
  telefono: string
  nacimiento: string | null
  ci: string
}

export type ForgotPasswordRequest = {
  email: string
  app_url: string
}

export type ResetPasswordRequest = {
  token: string
  password: string
}

// ============================================================================
// NOTA PARA PRODUCCIÓN: Eliminar esta mini-validación antes de subir a producción.
// Rama de pruebas (Dani): Credenciales de prueba habilitadas:
// - Administrador: admin@gmail.com     / Admin123!
// - Visitador:     visitador@gmail.com / visitador123!
// ============================================================================
const TEST_USERS = [
  { email: 'admin@gmail.com', password: 'Admin123!', role: 'admin' as const },
  { email: 'visitador@gmail.com', password: 'visitador123!', role: 'visitador' as const },
]

export const authService = {
  login: async (req: LoginRequest) => {
    // Mini-validación para usuarios de prueba (Eliminar en producción)
    const testMatch = TEST_USERS.find(
      (u) => u.email.toLowerCase() === req.email.trim().toLowerCase() && u.password === req.password,
    )

    try {
      const res = await apiClient.post<TokenResponse>('/api/auth/login', req, { auth: false })
      storage.setToken(res.token)
      storage.setRole(res.role)
      storage.setUser({ email: req.email, role: res.role })
      return res
    } catch (err) {
      // Si la API falla pero coincide con las credenciales de prueba, permitir acceso (Eliminar en producción)
      if (testMatch) {
        const dummyToken = `test-jwt-token-${testMatch.role}-${Date.now()}`
        storage.setToken(dummyToken)
        storage.setRole(testMatch.role)
        storage.setUser({ email: req.email, role: testMatch.role })
        return { token: dummyToken, token_type: 'Bearer', expires_in: 43200, role: testMatch.role }
      }
      throw err
    }
  },
  register: async (req: RegisterRequest) => {
    return apiClient.post<TokenResponse>('/api/auth/register', req, { auth: true })
  },
  getMe: () => apiClient.get<CurrentUser>('/api/auth/me'),
  updateMe: (payload: UpdateProfilePayload) => apiClient.put<CurrentUser>('/api/auth/me', payload),
  forgotPassword: (email: string, appUrl: string) =>
    apiClient.post<{ message: string }>('/api/auth/forgot-password', { email, app_url: appUrl }, { auth: false }),
  resetPassword: (token: string, password: string) =>
    apiClient.post<{ message: string }>('/api/auth/reset-password', { token, password }, { auth: false }),
  changePassword: (payload: ChangePasswordPayload) =>
    apiClient.put<{ message: string }>('/api/auth/password', payload),
  logout: () => storage.clear(),
  isAuthenticated: () => !!storage.getToken(),
  getRole: () => storage.getRole(),
}
