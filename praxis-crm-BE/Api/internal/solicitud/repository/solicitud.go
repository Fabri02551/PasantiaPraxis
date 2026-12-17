package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	medicorepo "gitlab.com/labpraxis/praxis-crm-be/api/internal/medico/repository"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/models"
)

var (
	ErrSinPermiso         = errors.New("no tienes permiso sobre este registro de cartera")
	ErrSolicitudDuplicada = errors.New("ya existe una solicitud pendiente para este registro")
	ErrNoEncontrado       = errors.New("registro no encontrado")
	ErrYaResuelta         = errors.New("la solicitud ya fue resuelta")
	ErrDatosInvalidos     = errors.New("datos propuestos inválidos")
	ErrCarteraModificada  = errors.New("la ficha cambió desde que se envió la solicitud")
)

type SolicitudRepository struct {
	pool *pgxpool.Pool
}

func NewSolicitudRepository(pool *pgxpool.Pool) *SolicitudRepository {
	return &SolicitudRepository{pool: pool}
}

const selectSolicitudCols = `
	s.id,
	s.visitador_id,
	TRIM(COALESCE(pv.nombre, '') || ' ' || COALESCE(pv.primer_apellido, '') || CASE WHEN COALESCE(pv.segundo_apellido, '') <> '' THEN ' ' || pv.segundo_apellido ELSE '' END) AS visitador_nombre,
	s.entidad_tipo,
	s.entidad_id,
	s.entidad_nombre,
	s.accion,
	COALESCE(s.motivo_visitador, ''),
	COALESCE(s.datos_actuales, '{}'::jsonb),
	s.datos_propuestos,
	s.estado,
	COALESCE(s.comentario_admin, ''),
	s.resuelto_por,
	TRIM(COALESCE(pa.nombre, '') || ' ' || COALESCE(pa.primer_apellido, '')) AS resuelto_por_nombre,
	s.leido_visitador,
	s.created_at,
	s.resolved_at
`

const fromSolicitudJoins = `
	FROM solicitud_cartera s
	LEFT JOIN persona pv ON pv.id = s.visitador_id
	LEFT JOIN persona pa ON pa.id = s.resuelto_por
`

func scanSolicitud(scan func(dest ...any) error) (*models.SolicitudCartera, error) {
	var item models.SolicitudCartera
	var propuestos []byte
	err := scan(
		&item.ID,
		&item.VisitadorID,
		&item.VisitadorNombre,
		&item.EntidadTipo,
		&item.EntidadID,
		&item.EntidadNombre,
		&item.Accion,
		&item.MotivoVisitador,
		&item.DatosActuales,
		&propuestos,
		&item.Estado,
		&item.ComentarioAdmin,
		&item.ResueltoPor,
		&item.ResueltoPorNombre,
		&item.LeidoVisitador,
		&item.CreatedAt,
		&item.ResolvedAt,
	)
	if err != nil {
		return nil, err
	}
	if len(propuestos) > 0 {
		item.DatosPropuestos = json.RawMessage(propuestos)
	}
	return &item, nil
}

type consultaFila interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func leerMedico(ctx context.Context, db consultaFila, id int, bloquear bool) (models.MedicoPayload, *int, bool, error) {
	var snap models.MedicoPayload
	var segundoAp *string
	var visitadorActual *int
	var status bool
	query := `
		SELECT
			p.nombre,
			p.primer_apellido,
			p.segundo_apellido,
			COALESCE(p.sexo, ''),
			COALESCE(p.correo, ''),
			COALESCE(p.telefono, ''),
			COALESCE(p.ci, ''),
			TO_CHAR(p.nacimiento, 'YYYY-MM-DD'),
			p.ciudad_id,
			m.codigo,
			m.matricula,
			m.especialidad_id,
			COALESCE(m.es_particular, false),
			COALESCE(m.clasificacion, 0),
			m.frecuencia_visita,
			COALESCE(m.direccion, '{}'::jsonb),
			COALESCE(m.notas, '{}'::jsonb),
			m.visitador_id,
			COALESCE(m.status, true)
		FROM medico m
		JOIN persona p ON p.id = m.persona_id
		WHERE m.persona_id = $1
	`
	if bloquear {
		query += " FOR UPDATE OF p, m"
	}
	err := db.QueryRow(ctx, query, id).Scan(
		&snap.Nombre,
		&snap.PrimerApellido,
		&segundoAp,
		&snap.Sexo,
		&snap.Correo,
		&snap.Telefono,
		&snap.CI,
		&snap.Nacimiento,
		&snap.CiudadID,
		&snap.Codigo,
		&snap.Matricula,
		&snap.EspecialidadID,
		&snap.EsParticular,
		&snap.Clasificacion,
		&snap.FrecuenciaVisita,
		&snap.Direccion,
		&snap.Notas,
		&visitadorActual,
		&status,
	)
	if segundoAp != nil {
		snap.SegundoApellido = *segundoAp
	}
	return snap, visitadorActual, status, err
}

func leerInstitucion(ctx context.Context, db consultaFila, id int, bloquear bool) (models.InstitucionPayload, *int, bool, error) {
	var snap models.InstitucionPayload
	var visitadorActual *int
	var status bool
	query := `
		SELECT
			nombre,
			COALESCE(razon_social, ''),
			COALESCE(nit, ''),
			COALESCE(tipo_contrato, ''),
			COALESCE(telefono, ''),
			COALESCE(correo, ''),
			ciudad_id,
			COALESCE(es_particular, false),
			COALESCE(clasificacion, 0),
			COALESCE(direccion, '{}'::jsonb),
			visitador_id,
			COALESCE(status, true)
		FROM institucion
		WHERE id = $1
	`
	if bloquear {
		query += " FOR UPDATE"
	}
	err := db.QueryRow(ctx, query, id).Scan(
		&snap.Nombre,
		&snap.RazonSocial,
		&snap.NIT,
		&snap.TipoContrato,
		&snap.Telefono,
		&snap.Correo,
		&snap.CiudadID,
		&snap.EsParticular,
		&snap.Clasificacion,
		&snap.Direccion,
		&visitadorActual,
		&status,
	)
	return snap, visitadorActual, status, err
}

func (r *SolicitudRepository) Create(ctx context.Context, visitadorID int, req models.CreateSolicitudRequest) (*models.SolicitudCartera, error) {
	var entidadNombre string
	var actualesBytes []byte
	var propuestosBytes []byte

	switch req.EntidadTipo {
	case "medico":
		snap, visitadorActual, status, err := leerMedico(ctx, r.pool, req.EntidadID, false)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNoEncontrado
		}
		if err != nil {
			return nil, err
		}
		if !status {
			return nil, fmt.Errorf("%w: el médico ya fue dado de baja", ErrNoEncontrado)
		}
		if visitadorActual == nil || *visitadorActual != visitadorID {
			return nil, ErrSinPermiso
		}
		entidadNombre = strings.TrimSpace(strings.Join([]string{snap.Nombre, snap.PrimerApellido, snap.SegundoApellido}, " "))
		entidadNombre = strings.Join(strings.Fields(entidadNombre), " ")

		actualesBytes, err = json.Marshal(snap)
		if err != nil {
			return nil, err
		}

		if req.Accion == "editar" {
			var prop models.MedicoPayload
			if len(req.DatosPropuestos) == 0 || json.Unmarshal(req.DatosPropuestos, &prop) != nil {
				return nil, fmt.Errorf("%w: formato de médico inválido", ErrDatosInvalidos)
			}
			prop.Nombre = strings.TrimSpace(prop.Nombre)
			prop.PrimerApellido = strings.TrimSpace(prop.PrimerApellido)
			prop.SegundoApellido = strings.TrimSpace(prop.SegundoApellido)
			prop.Matricula = strings.TrimSpace(prop.Matricula)
			prop.Sexo = strings.TrimSpace(prop.Sexo)
			prop.Correo = strings.TrimSpace(prop.Correo)
			prop.Telefono = strings.TrimSpace(prop.Telefono)
			prop.CI = strings.TrimSpace(prop.CI)
			if prop.Nombre == "" || prop.PrimerApellido == "" || prop.Matricula == "" || prop.EspecialidadID <= 0 || prop.Sexo == "" {
				return nil, fmt.Errorf("%w: nombre, primer apellido, sexo, matrícula y especialidad son obligatorios", ErrDatosInvalidos)
			}
			if len(prop.Direccion) == 0 {
				prop.Direccion = json.RawMessage(`[]`)
			}
			if len(prop.Notas) == 0 {
				prop.Notas = json.RawMessage(`{}`)
			}
			propuestosBytes, err = json.Marshal(prop)
			if err != nil {
				return nil, err
			}
		}

	case "institucion":
		snap, visitadorActual, status, err := leerInstitucion(ctx, r.pool, req.EntidadID, false)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNoEncontrado
		}
		if err != nil {
			return nil, err
		}
		if !status {
			return nil, fmt.Errorf("%w: la institución ya fue dada de baja", ErrNoEncontrado)
		}
		if visitadorActual == nil || *visitadorActual != visitadorID {
			return nil, ErrSinPermiso
		}
		entidadNombre = strings.TrimSpace(snap.Nombre)
		actualesBytes, err = json.Marshal(snap)
		if err != nil {
			return nil, err
		}

		if req.Accion == "editar" {
			var prop models.InstitucionPayload
			if len(req.DatosPropuestos) == 0 || json.Unmarshal(req.DatosPropuestos, &prop) != nil {
				return nil, fmt.Errorf("%w: formato de institución inválido", ErrDatosInvalidos)
			}
			prop.Nombre = strings.TrimSpace(prop.Nombre)
			prop.RazonSocial = strings.TrimSpace(prop.RazonSocial)
			prop.NIT = strings.TrimSpace(prop.NIT)
			prop.TipoContrato = strings.TrimSpace(prop.TipoContrato)
			prop.Telefono = strings.TrimSpace(prop.Telefono)
			prop.Correo = strings.TrimSpace(prop.Correo)
			if prop.Nombre == "" || prop.NIT == "" {
				return nil, fmt.Errorf("%w: el nombre y el NIT son obligatorios", ErrDatosInvalidos)
			}
			if len(prop.Direccion) == 0 {
				prop.Direccion = json.RawMessage(`[]`)
			}
			propuestosBytes, err = json.Marshal(prop)
			if err != nil {
				return nil, err
			}
		}

	default:
		return nil, fmt.Errorf("%w: entidad_tipo debe ser 'medico' o 'institucion'", ErrDatosInvalidos)
	}

	var newID int
	var propArg any
	if len(propuestosBytes) > 0 {
		propArg = propuestosBytes
	}
	err := r.pool.QueryRow(ctx, `
		INSERT INTO solicitud_cartera (
			visitador_id, entidad_tipo, entidad_id, entidad_nombre, accion,
			motivo_visitador, datos_actuales, datos_propuestos, estado, leido_visitador
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pendiente', true)
		RETURNING id
	`,
		visitadorID,
		req.EntidadTipo,
		req.EntidadID,
		entidadNombre,
		req.Accion,
		strings.TrimSpace(req.MotivoVisitador),
		actualesBytes,
		propArg,
	).Scan(&newID)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate key") {
			return nil, ErrSolicitudDuplicada
		}
		return nil, err
	}

	return r.GetByID(ctx, newID)
}

func (r *SolicitudRepository) GetByID(ctx context.Context, id int) (*models.SolicitudCartera, error) {
	item, err := scanSolicitud(func(dest ...any) error {
		return r.pool.QueryRow(ctx, `SELECT `+selectSolicitudCols+fromSolicitudJoins+` WHERE s.id = $1`, id).Scan(dest...)
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoEncontrado
	}
	if err != nil {
		return nil, err
	}
	return item, nil
}

func (r *SolicitudRepository) ListAdmin(ctx context.Context, estado string) ([]models.SolicitudCartera, error) {
	query := `SELECT ` + selectSolicitudCols + fromSolicitudJoins + `
		WHERE ($1 = '' OR s.estado = $1)
		ORDER BY CASE WHEN s.estado = 'pendiente' THEN 0 ELSE 1 END, s.created_at DESC
		LIMIT 200`
	rows, err := r.pool.Query(ctx, query, strings.TrimSpace(estado))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]models.SolicitudCartera, 0)
	for rows.Next() {
		item, err := scanSolicitud(rows.Scan)
		if err != nil {
			return nil, err
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

func (r *SolicitudRepository) ListByVisitador(ctx context.Context, visitadorID int) ([]models.SolicitudCartera, error) {
	query := `SELECT ` + selectSolicitudCols + fromSolicitudJoins + `
		WHERE s.visitador_id = $1
		ORDER BY
			CASE WHEN s.estado <> 'pendiente' AND s.leido_visitador = false THEN 0
			     WHEN s.estado = 'pendiente' THEN 1
			     ELSE 2 END,
			COALESCE(s.resolved_at, s.created_at) DESC
		LIMIT 100`
	rows, err := r.pool.Query(ctx, query, visitadorID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]models.SolicitudCartera, 0)
	for rows.Next() {
		item, err := scanSolicitud(rows.Scan)
		if err != nil {
			return nil, err
		}
		out = append(out, *item)
	}
	return out, rows.Err()
}

func (r *SolicitudRepository) MarcarLeidasVisitador(ctx context.Context, visitadorID int, solicitudID *int) error {
	if solicitudID != nil {
		_, err := r.pool.Exec(ctx,
			`UPDATE solicitud_cartera SET leido_visitador = true WHERE id = $1 AND visitador_id = $2`,
			*solicitudID, visitadorID)
		return err
	}
	_, err := r.pool.Exec(ctx,
		`UPDATE solicitud_cartera SET leido_visitador = true WHERE visitador_id = $1 AND estado <> 'pendiente' AND leido_visitador = false`,
		visitadorID)
	return err
}

func (r *SolicitudRepository) Rechazar(ctx context.Context, id int, adminID *int, comentario string) (*models.SolicitudCartera, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE solicitud_cartera
		SET estado = 'rechazada',
		    comentario_admin = $2,
		    resuelto_por = $3,
		    leido_visitador = false,
		    resolved_at = NOW()
		WHERE id = $1 AND estado = 'pendiente'
	`, id, strings.TrimSpace(comentario), adminID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		if _, err := r.GetByID(ctx, id); err != nil {
			return nil, err
		}
		return nil, ErrYaResuelta
	}
	return r.GetByID(ctx, id)
}

func (r *SolicitudRepository) Aprobar(ctx context.Context, id int, adminID *int, comentario string) (*models.SolicitudCartera, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var entidadTipo, accion, estado string
	var entidadID, visitadorID int
	var originales, propuestos json.RawMessage

	err = tx.QueryRow(ctx, `
		SELECT entidad_tipo, entidad_id, accion, estado, visitador_id, datos_actuales, datos_propuestos
		FROM solicitud_cartera
		WHERE id = $1
		FOR UPDATE
	`, id).Scan(&entidadTipo, &entidadID, &accion, &estado, &visitadorID, &originales, &propuestos)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoEncontrado
	}
	if err != nil {
		return nil, err
	}
	if estado != "pendiente" {
		return nil, ErrYaResuelta
	}

	switch entidadTipo {
	case "medico":
		vigente, propietario, activo, err := leerMedico(ctx, tx, entidadID, true)
		if err := comprobarCartera(propietario, visitadorID, activo, err); err != nil {
			return nil, err
		}
		if accion == "editar" {
			if err := editarMedico(ctx, tx, entidadID, adminID, vigente, originales, propuestos); err != nil {
				return nil, err
			}
		} else {
			if _, err := medicorepo.DarDeBajaEnTransaccion(ctx, tx, entidadID, adminID); err != nil {
				return nil, err
			}
		}
	case "institucion":
		vigente, propietario, activo, err := leerInstitucion(ctx, tx, entidadID, true)
		if err := comprobarCartera(propietario, visitadorID, activo, err); err != nil {
			return nil, err
		}
		if accion == "editar" {
			if err := editarInstitucion(ctx, tx, entidadID, adminID, vigente, originales, propuestos); err != nil {
				return nil, err
			}
		} else {
			if _, err := tx.Exec(ctx, `
				UPDATE institucion SET status = false, modificado_por = $2, ultima_modificacion = NOW()
				WHERE id = $1
			`, entidadID, adminID); err != nil {
				return nil, err
			}
		}
	}

	_, err = tx.Exec(ctx, `
		UPDATE solicitud_cartera
		SET estado = 'aprobada',
		    comentario_admin = $2,
		    resuelto_por = $3,
		    leido_visitador = false,
		    resolved_at = NOW()
		WHERE id = $1
	`, id, strings.TrimSpace(comentario), adminID)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	return r.GetByID(ctx, id)
}
