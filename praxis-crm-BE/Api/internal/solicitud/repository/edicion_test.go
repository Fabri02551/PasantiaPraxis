package repository

import (
	"encoding/json"
	"errors"
	"testing"
)

func TestCambiosSolicitados(t *testing.T) {
	original := json.RawMessage(`{"direccion":[{"x":1,"detalle":"antes"}],"telefono":"123","ciudad_id":5}`)
	propuesta := json.RawMessage(`{"direccion":[{"detalle":"después","x":1.0}],"telefono":"123","ciudad_id":null}`)
	for _, caso := range []struct {
		nombre    string
		vigente   json.RawMessage
		campos    int
		conflicto bool
	}{
		{"preserva el teléfono editado después", json.RawMessage(`{"direccion":[{"detalle":"antes","x":1}],"telefono":"456","ciudad_id":5}`), 2, false},
		{"acepta cambios ya aplicados", json.RawMessage(`{"direccion":[{"x":1,"detalle":"después"}],"telefono":"456","ciudad_id":null}`), 0, false},
		{"rechaza una segunda edición de la dirección", json.RawMessage(`{"direccion":[{"x":1,"detalle":"otra"}],"telefono":"123","ciudad_id":5}`), 0, true},
	} {
		t.Run(caso.nombre, func(t *testing.T) {
			cambios, err := cambiosSolicitados(caso.vigente, original, propuesta)
			if caso.conflicto {
				if !errors.Is(err, ErrCarteraModificada) || cambios != nil {
					t.Fatalf("se esperaba un conflicto sin cambios aplicables, llegó %v, %v", cambios, err)
				}
				return
			}
			if err != nil || len(cambios) != caso.campos || cambios["telefono"] != nil {
				t.Fatalf("cambios inesperados: %v, error: %v", cambios, err)
			}
			if caso.campos > 0 && string(cambios["ciudad_id"]) != "null" {
				t.Fatal("se perdió la eliminación explícita de ciudad")
			}
		})
	}
}
