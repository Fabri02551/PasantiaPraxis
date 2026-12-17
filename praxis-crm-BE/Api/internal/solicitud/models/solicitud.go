package models

import (
	"encoding/json"
	"time"
)

type MedicoPayload struct {
	Nombre           string          `json:"nombre"`
	PrimerApellido   string          `json:"primer_apellido"`
	SegundoApellido  string          `json:"segundo_apellido"`
	Sexo             string          `json:"sexo"`
	Correo           string          `json:"correo"`
	Telefono         string          `json:"telefono"`
	CI               string          `json:"ci"`
	Nacimiento       *string         `json:"nacimiento,omitempty"`
	CiudadID         *int            `json:"ciudad_id"`
	Codigo           *string         `json:"codigo,omitempty"`
	Matricula        string          `json:"matricula"`
	EspecialidadID   int             `json:"especialidad_id"`
	EsParticular     bool            `json:"es_particular"`
	Clasificacion    int             `json:"clasificacion"`
	FrecuenciaVisita *string         `json:"frecuencia_visita,omitempty"`
	Direccion        json.RawMessage `json:"direccion"`
	Notas            json.RawMessage `json:"notas"`
}

type InstitucionPayload struct {
	Nombre        string          `json:"nombre"`
	RazonSocial   string          `json:"razon_social"`
	NIT           string          `json:"nit"`
	TipoContrato  string          `json:"tipo_contrato"`
	Telefono      string          `json:"telefono"`
	Correo        string          `json:"correo"`
	CiudadID      *int            `json:"ciudad_id"`
	EsParticular  bool            `json:"es_particular"`
	Clasificacion int             `json:"clasificacion"`
	Direccion     json.RawMessage `json:"direccion"`
}

type SolicitudCartera struct {
	ID                int             `json:"id"`
	VisitadorID       int             `json:"visitador_id"`
	VisitadorNombre   string          `json:"visitador_nombre"`
	EntidadTipo       string          `json:"entidad_tipo"`
	EntidadID         int             `json:"entidad_id"`
	EntidadNombre     string          `json:"entidad_nombre"`
	Accion            string          `json:"accion"`
	MotivoVisitador   string          `json:"motivo_visitador"`
	DatosActuales     json.RawMessage `json:"datos_actuales"`
	DatosPropuestos   json.RawMessage `json:"datos_propuestos,omitempty"`
	Estado            string          `json:"estado"`
	ComentarioAdmin   string          `json:"comentario_admin"`
	ResueltoPor       *int            `json:"resuelto_por"`
	ResueltoPorNombre string          `json:"resuelto_por_nombre,omitempty"`
	LeidoVisitador    bool            `json:"leido_visitador"`
	CreatedAt         time.Time       `json:"created_at"`
	ResolvedAt        *time.Time      `json:"resolved_at,omitempty"`
}

type CreateSolicitudRequest struct {
	EntidadTipo     string          `json:"entidad_tipo"`
	EntidadID       int             `json:"entidad_id"`
	Accion          string          `json:"accion"`
	MotivoVisitador string          `json:"motivo_visitador"`
	DatosPropuestos json.RawMessage `json:"datos_propuestos,omitempty"`
}

type ResolverSolicitudRequest struct {
	ComentarioAdmin string `json:"comentario_admin"`
}
