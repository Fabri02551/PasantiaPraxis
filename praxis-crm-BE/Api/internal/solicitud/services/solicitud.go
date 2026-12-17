package services

import (
	"context"

	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/models"
	"gitlab.com/labpraxis/praxis-crm-be/api/internal/solicitud/repository"
)

type SolicitudService struct {
	repo *repository.SolicitudRepository
}

func NewSolicitudService(repo *repository.SolicitudRepository) *SolicitudService {
	return &SolicitudService{repo: repo}
}

func (s *SolicitudService) Create(ctx context.Context, visitadorID int, req models.CreateSolicitudRequest) (*models.SolicitudCartera, error) {
	return s.repo.Create(ctx, visitadorID, req)
}

func (s *SolicitudService) ListAdmin(ctx context.Context, estado string) ([]models.SolicitudCartera, error) {
	return s.repo.ListAdmin(ctx, estado)
}

func (s *SolicitudService) ListByVisitador(ctx context.Context, visitadorID int) ([]models.SolicitudCartera, error) {
	return s.repo.ListByVisitador(ctx, visitadorID)
}

func (s *SolicitudService) MarcarLeidasVisitador(ctx context.Context, visitadorID int, solicitudID *int) error {
	return s.repo.MarcarLeidasVisitador(ctx, visitadorID, solicitudID)
}

func (s *SolicitudService) Aprobar(ctx context.Context, id int, adminID *int, comentario string) (*models.SolicitudCartera, error) {
	return s.repo.Aprobar(ctx, id, adminID, comentario)
}

func (s *SolicitudService) Rechazar(ctx context.Context, id int, adminID *int, comentario string) (*models.SolicitudCartera, error) {
	return s.repo.Rechazar(ctx, id, adminID, comentario)
}
