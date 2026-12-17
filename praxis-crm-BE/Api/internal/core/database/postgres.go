package database

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func NewPool(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("unable to parse database config: %w", err)
	}

	cfg.MaxConns = 25
	cfg.MinConns = 4
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("unable to create connection pool: %w", err)
	}

	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("unable to ping database: %w", err)
	}

	log.Println("database: conexión establecida")
	return pool, nil
}

// EnsureIndexes crea de forma idempotente tablas nuevas e índices de rendimiento
// faltantes en bases ya desplegadas (init.sql solo corre en volúmenes nuevos).
func EnsureIndexes(ctx context.Context, pool *pgxpool.Pool) {
	stmts := []string{
		`CREATE INDEX IF NOT EXISTS idx_medico_visitador ON medico(visitador_id)`,
		`CREATE INDEX IF NOT EXISTS idx_medico_status ON medico(status)`,
		`CREATE INDEX IF NOT EXISTS idx_visita_registrada ON visita(registrada)`,
		`CREATE INDEX IF NOT EXISTS idx_visita_visitador_estado_tentativa ON visita(id_visitador, estado, fecha_visita_tentativa)`,
		`CREATE TABLE IF NOT EXISTS solicitud_cartera (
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
		)`,
		`CREATE INDEX IF NOT EXISTS idx_solicitud_cartera_estado ON solicitud_cartera(estado, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_solicitud_cartera_visitador ON solicitud_cartera(visitador_id, created_at DESC)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_solicitud_cartera_pendiente_uniq ON solicitud_cartera(entidad_tipo, entidad_id) WHERE estado = 'pendiente'`,
	}
	for _, stmt := range stmts {
		if _, err := pool.Exec(ctx, stmt); err != nil {
			log.Printf("database: aviso creando índice (%s): %v", stmt, err)
		}
	}
}
