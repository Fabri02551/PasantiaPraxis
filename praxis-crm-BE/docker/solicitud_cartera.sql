-- ============================================================
-- Praxis CRM - Tabla de Solicitudes de Edición / Eliminación de Cartera
-- Ejecutable en caliente sin reiniciar ni borrar la base de datos:
--   Get-Content praxis-crm-BE/docker/solicitud_cartera.sql | docker exec -i praxis-db psql -U praxis -d praxis_crm
-- ============================================================

CREATE TABLE IF NOT EXISTS solicitud_cartera (
    id SERIAL PRIMARY KEY,
    visitador_id INTEGER NOT NULL REFERENCES persona(id) ON DELETE CASCADE,
    entidad_tipo VARCHAR(20) NOT NULL CHECK (entidad_tipo IN ('medico', 'institucion')),
    entidad_id INTEGER NOT NULL,
    entidad_nombre VARCHAR(255) NOT NULL,
    accion VARCHAR(20) NOT NULL CHECK (accion IN ('editar', 'eliminar')),
    motivo_visitador TEXT NOT NULL DEFAULT '',
    datos_actuales JSONB NOT NULL DEFAULT '{}'::jsonb,
    datos_propuestos JSONB,
    estado VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'rechazada')),
    comentario_admin TEXT NOT NULL DEFAULT '',
    resuelto_por INTEGER REFERENCES persona(id) ON DELETE SET NULL,
    leido_visitador BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_solicitud_cartera_estado
    ON solicitud_cartera(estado, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_solicitud_cartera_visitador
    ON solicitud_cartera(visitador_id, created_at DESC);

-- Evita solicitudes duplicadas simultáneas sobre el mismo médico o institución
CREATE UNIQUE INDEX IF NOT EXISTS idx_solicitud_cartera_pendiente_uniq
    ON solicitud_cartera(entidad_tipo, entidad_id)
    WHERE estado = 'pendiente';
