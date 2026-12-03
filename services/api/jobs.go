package main

// Deploy work is queued with River (Postgres-backed) in the same
// transaction as the change that needs it, so a deployment row and its job
// commit together or not at all. The API only inserts jobs; the worker
// (services/worker) runs them. River's tables are created by its own
// migrator at API start (idempotent, under an advisory lock).

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"
)

// DeploymentJob asks the worker to bring a deployment to its desired state.
// The worker reads everything else from the database.
type DeploymentJob struct {
	OrgID        string `json:"orgId"`
	DeploymentID string `json:"deploymentId"`
	// deploy | destroy | sync_secret (endpoint keys changed)
	Action string `json:"action"`
}

func (DeploymentJob) Kind() string { return "deployment" }

func (DeploymentJob) InsertOpts() river.InsertOpts {
	return river.InsertOpts{Queue: "deployments", MaxAttempts: 5}
}

// Jobs enqueues work inside a tenant transaction.
type Jobs interface {
	Enqueue(ctx context.Context, tx pgx.Tx, job DeploymentJob) error
}

type riverJobs struct {
	client *river.Client[pgx.Tx]
}

// NewRiverJobs migrates River's schema and returns an insert-only client.
func NewRiverJobs(ctx context.Context, p *pgxpool.Pool) (*riverJobs, error) {
	drv := riverpgxv5.New(p)
	m, err := rivermigrate.New(drv, nil)
	if err != nil {
		return nil, err
	}
	if _, err := m.Migrate(ctx, rivermigrate.DirectionUp, nil); err != nil {
		return nil, fmt.Errorf("river migrate: %w", err)
	}
	c, err := river.NewClient(drv, &river.Config{})
	if err != nil {
		return nil, err
	}
	return &riverJobs{client: c}, nil
}

// Enqueue inserts the job as the connecting role (River's tables are not
// tenant tables and the tenant role has no access to them), then returns
// the transaction to the tenant role.
func (j *riverJobs) Enqueue(ctx context.Context, tx pgx.Tx, job DeploymentJob) error {
	if _, err := tx.Exec(ctx, `reset role`); err != nil {
		return err
	}
	if _, err := j.client.InsertTx(ctx, tx, job, nil); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `set local role openharness_tenant`)
	return err
}
