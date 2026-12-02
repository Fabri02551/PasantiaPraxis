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

// EnsureIndexes crea de forma idempotente índices de rendimiento faltantes en
// bases ya desplegadas (init.sql solo corre en volúmenes nuevos).
func EnsureIndexes(ctx context.Context, pool *pgxpool.Pool) {
	stmts := []string{
		`CREATE INDEX IF NOT EXISTS idx_medico_visitador ON medico(visitador_id)`,
		`CREATE INDEX IF NOT EXISTS idx_medico_status ON medico(status)`,
		`CREATE INDEX IF NOT EXISTS idx_visita_registrada ON visita(registrada)`,
		`CREATE INDEX IF NOT EXISTS idx_visita_visitador_estado_tentativa ON visita(id_visitador, estado, fecha_visita_tentativa)`,
	}
	for _, stmt := range stmts {
		if _, err := pool.Exec(ctx, stmt); err != nil {
			log.Printf("database: aviso creando índice (%s): %v", stmt, err)
		}
	}
}
