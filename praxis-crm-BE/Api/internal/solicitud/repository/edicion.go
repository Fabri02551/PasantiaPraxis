package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/models"
)

func comprobarCartera(propietario *int, visitadorID int, activo bool, err error) error {
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !activo) {
		return ErrNoEncontrado
	}
	if err != nil {
		return err
	}
	if propietario == nil || *propietario != visitadorID {
		return fmt.Errorf("%w: el registro ya no está en la cartera del solicitante", ErrCarteraModificada)
	}
	return nil
}

type camposEdicion map[string]json.RawMessage

func mismoValor(a, b json.RawMessage) bool {
	var valorA, valorB any
	// Los campos omitidos en las solicitudes anteriores equivalen a null.
	if len(a) != 0 && json.Unmarshal(a, &valorA) != nil {
		return false
	}
	if len(b) != 0 && json.Unmarshal(b, &valorB) != nil {
		return false
	}
	return reflect.DeepEqual(valorA, valorB)
}

func cambiosSolicitados(vigente any, originales, propuestos json.RawMessage) (camposEdicion, error) {
	var original, propuesta, actual camposEdicion
	if json.Unmarshal(originales, &original) != nil || len(original) == 0 ||
		json.Unmarshal(propuestos, &propuesta) != nil || len(propuesta) == 0 {
		return nil, ErrDatosInvalidos
	}
	actualJSON, err := json.Marshal(vigente)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(actualJSON, &actual); err != nil {
		return nil, err
	}

	cambios := make(camposEdicion)
	var conflictos []string
	for campo, valor := range propuesta {
		if mismoValor(original[campo], valor) || mismoValor(actual[campo], valor) {
			continue
		}
		if !mismoValor(original[campo], actual[campo]) {
			conflictos = append(conflictos, campo)
			continue
		}
		cambios[campo] = valor
	}
	if len(conflictos) != 0 {
		slices.Sort(conflictos)
		return nil, fmt.Errorf("%w: %s. Revisa la ficha vigente antes de solicitar otra edición", ErrCarteraModificada, strings.Join(conflictos, ", "))
	}
	return cambios, nil
}

func (c camposEdicion) convertirVaciosEnNulos(campos ...string) {
	for _, campo := range campos {
		if mismoValor(c[campo], json.RawMessage(`""`)) {
			c[campo] = json.RawMessage(`null`)
		}
	}
}

func editarMedico(ctx context.Context, tx pgx.Tx, id int, adminID *int, vigente models.MedicoPayload, originales, propuestos json.RawMessage) error {
	// Estos campos opcionales se conservaban cuando llegaban vacíos en la propuesta.
	var propuesta camposEdicion
	if err := json.Unmarshal(propuestos, &propuesta); err != nil {
		return ErrDatosInvalidos
	}
	for _, campo := range []string{"nacimiento", "codigo", "frecuencia_visita"} {
		var valor string
		if raw, existe := propuesta[campo]; existe && json.Unmarshal(raw, &valor) == nil && strings.TrimSpace(valor) == "" {
			delete(propuesta, campo)
		}
	}
	propuestos, err := json.Marshal(propuesta)
	if err != nil {
		return err
	}
	cambios, err := cambiosSolicitados(vigente, originales, propuestos)
	if err != nil || len(cambios) == 0 {
		return err
	}
	cambios.convertirVaciosEnNulos("segundo_apellido", "correo", "telefono", "ci")
	_, err = tx.Exec(ctx, `
		UPDATE persona AS p SET
			(nombre, primer_apellido, segundo_apellido, sexo, correo, telefono, ci, ciudad_id, nacimiento) = (
				SELECT nombre, primer_apellido, segundo_apellido, sexo, correo, telefono, ci, ciudad_id, nacimiento
				FROM jsonb_populate_record(p, $2::jsonb)
			)
		WHERE p.id = $1
	`, id, cambios)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		UPDATE medico AS m SET
			(codigo, matricula, especialidad_id, es_particular, clasificacion, frecuencia_visita, direccion, notas) = (
				SELECT codigo, matricula, especialidad_id, es_particular, clasificacion, frecuencia_visita, direccion, notas
				FROM jsonb_populate_record(m, $2::jsonb)
			),
			modificado_por = $3, ultima_modificacion = NOW()
		WHERE m.persona_id = $1
	`, id, cambios, adminID)
	return err
}

func editarInstitucion(ctx context.Context, tx pgx.Tx, id int, adminID *int, vigente models.InstitucionPayload, originales, propuestos json.RawMessage) error {
	cambios, err := cambiosSolicitados(vigente, originales, propuestos)
	if err != nil || len(cambios) == 0 {
		return err
	}
	cambios.convertirVaciosEnNulos("nit")
	_, err = tx.Exec(ctx, `
		UPDATE institucion AS i SET
			(nombre, razon_social, nit, tipo_contrato, telefono, correo, ciudad_id, es_particular, clasificacion, direccion) = (
				SELECT nombre, razon_social, nit, tipo_contrato, telefono, correo, ciudad_id, es_particular, clasificacion, direccion
				FROM jsonb_populate_record(i, $2::jsonb)
			),
			modificado_por = $3, ultima_modificacion = NOW()
		WHERE i.id = $1
	`, id, cambios, adminID)
	return err
}
