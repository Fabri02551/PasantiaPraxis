package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/models"
)

var (
	ErrSinPermiso         = errors.New("no tienes permiso sobre este registro de cartera")
	ErrSolicitudDuplicada = errors.New("ya existe una solicitud pendiente para este registro")
	ErrNoEncontrado       = errors.New("registro no encontrado")
	ErrYaResuelta         = errors.New("la solicitud ya fue resuelta")
	ErrDatosInvalidos     = errors.New("datos propuestos inválidos")
)

var matriculaEliminadoRe = regexp.MustCompile(`^E-(\d+)$`)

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

func (r *SolicitudRepository) Create(ctx context.Context, visitadorID int, req models.CreateSolicitudRequest) (*models.SolicitudCartera, error) {
	var entidadNombre string
	var actualesBytes []byte
	var propuestosBytes []byte

	switch req.EntidadTipo {
	case "medico":
		var snap models.MedicoPayload
		var segundoAp *string
		var visitadorActual *int
		var status bool
		err := r.pool.QueryRow(ctx, `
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
		`, req.EntidadID).Scan(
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
		if segundoAp != nil {
			snap.SegundoApellido = *segundoAp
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
		var snap models.InstitucionPayload
		var visitadorActual *int
		var status bool
		err := r.pool.QueryRow(ctx, `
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
		`, req.EntidadID).Scan(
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
	var entidadID int
	var propuestos []byte

	err = tx.QueryRow(ctx, `
		SELECT entidad_tipo, entidad_id, accion, estado, datos_propuestos
		FROM solicitud_cartera
		WHERE id = $1
		FOR UPDATE
	`, id).Scan(&entidadTipo, &entidadID, &accion, &estado, &propuestos)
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
		if accion == "editar" {
			var p models.MedicoPayload
			if err := json.Unmarshal(propuestos, &p); err != nil {
				return nil, fmt.Errorf("%w: %v", ErrDatosInvalidos, err)
			}
			var segAp *string
			if strings.TrimSpace(p.SegundoApellido) != "" {
				s := strings.TrimSpace(p.SegundoApellido)
				segAp = &s
			}
			var nacPtr *string
			if p.Nacimiento != nil && strings.TrimSpace(*p.Nacimiento) != "" {
				s := strings.TrimSpace(*p.Nacimiento)
				nacPtr = &s
			}
			_, err = tx.Exec(ctx, `
				UPDATE persona
				SET nombre = $1,
				    primer_apellido = $2,
				    segundo_apellido = $3,
				    sexo = $4,
				    correo = NULLIF($5, ''),
				    telefono = NULLIF($6, ''),
				    ci = NULLIF($7, ''),
				    ciudad_id = $8,
				    nacimiento = COALESCE($9::date, nacimiento)
				WHERE id = $10
			`, p.Nombre, p.PrimerApellido, segAp, p.Sexo, p.Correo, p.Telefono, p.CI, p.CiudadID, nacPtr, entidadID)
			if err != nil {
				return nil, err
			}

			dirJSON := p.Direccion
			if len(dirJSON) == 0 {
				dirJSON = []byte(`[]`)
			}
			notasJSON := p.Notas
			if len(notasJSON) == 0 {
				notasJSON = []byte(`{}`)
			}
			var codPtr *string
			if p.Codigo != nil && strings.TrimSpace(*p.Codigo) != "" {
				s := strings.TrimSpace(*p.Codigo)
				codPtr = &s
			}
			var frecPtr *string
			if p.FrecuenciaVisita != nil {
				s := strings.TrimSpace(*p.FrecuenciaVisita)
				frecPtr = &s
			}
			tag, err := tx.Exec(ctx, `
				UPDATE medico
				SET codigo = COALESCE(NULLIF($1, ''), codigo),
				    matricula = $2,
				    especialidad_id = $3,
				    es_particular = $4,
				    clasificacion = $5,
				    frecuencia_visita = COALESCE(NULLIF($6, ''), frecuencia_visita),
				    direccion = $7,
				    notas = $8,
				    modificado_por = $9,
				    ultima_modificacion = NOW()
				WHERE persona_id = $10
			`, codPtr, p.Matricula, p.EspecialidadID, p.EsParticular, p.Clasificacion, frecPtr, dirJSON, notasJSON, adminID, entidadID)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() == 0 {
				return nil, ErrNoEncontrado
			}
		} else if accion == "eliminar" {
			nuevaMat, err := siguienteMatriculaEliminadoTx(ctx, tx)
			if err != nil {
				return nil, err
			}
			tag, err := tx.Exec(ctx, `
				UPDATE medico
				SET status = false,
				    matricula = $2,
				    modificado_por = $3,
				    ultima_modificacion = NOW()
				WHERE persona_id = $1 AND status = true
			`, entidadID, nuevaMat, adminID)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() == 0 {
				return nil, fmt.Errorf("%w: el médico ya había sido eliminado", ErrNoEncontrado)
			}
		}

	case "institucion":
		if accion == "editar" {
			var p models.InstitucionPayload
			if err := json.Unmarshal(propuestos, &p); err != nil {
				return nil, fmt.Errorf("%w: %v", ErrDatosInvalidos, err)
			}
			dirJSON := p.Direccion
			if len(dirJSON) == 0 {
				dirJSON = []byte(`[]`)
			}
			tag, err := tx.Exec(ctx, `
				UPDATE institucion
				SET nombre = $1,
				    razon_social = $2,
				    nit = NULLIF($3, ''),
				    tipo_contrato = $4,
				    telefono = $5,
				    correo = $6,
				    ciudad_id = $7,
				    es_particular = $8,
				    clasificacion = $9,
				    direccion = $10,
				    modificado_por = $11,
				    ultima_modificacion = NOW()
				WHERE id = $12
			`, p.Nombre, p.RazonSocial, p.NIT, p.TipoContrato, p.Telefono, p.Correo, p.CiudadID, p.EsParticular, p.Clasificacion, dirJSON, adminID, entidadID)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() == 0 {
				return nil, ErrNoEncontrado
			}
		} else if accion == "eliminar" {
			tag, err := tx.Exec(ctx, `
				UPDATE institucion
				SET status = false,
				    modificado_por = $2,
				    ultima_modificacion = NOW()
				WHERE id = $1 AND COALESCE(status, true) = true
			`, entidadID, adminID)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() == 0 {
				return nil, fmt.Errorf("%w: la institución ya había sido eliminada", ErrNoEncontrado)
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

func siguienteMatriculaEliminadoTx(ctx context.Context, tx pgx.Tx) (string, error) {
	rows, err := tx.Query(ctx, `SELECT matricula FROM medico WHERE matricula LIKE 'E-%'`)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	max := 0
	for rows.Next() {
		var m string
		if err := rows.Scan(&m); err != nil {
			return "", err
		}
		if sub := matriculaEliminadoRe.FindStringSubmatch(strings.TrimSpace(m)); sub != nil {
			if n, err := strconv.Atoi(sub[1]); err == nil && n > max {
				max = n
			}
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return fmt.Sprintf("E-%04d", max+1), nil
}
