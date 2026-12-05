package main

// Running the Pulumi program with the Automation API: one stack per
// deployment ("dep-<id>"), state in PULUMI_BACKEND_URL (a volume today, R2
// later), secrets in state encrypted with PULUMI_CONFIG_PASSPHRASE.
//
// AWS credentials never enter the state: the AWS provider gets them from
// the environment of the Pulumi process (AWS_ROLE_ARN plus a web identity
// token file, so it calls AssumeRoleWithWebIdentity itself). Each operation
// gets a fresh 5-minute token, so destroying a months-old stack still works.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/pulumi/pulumi/sdk/v3/go/auto"
	"github.com/pulumi/pulumi/sdk/v3/go/auto/optdestroy"
	"github.com/pulumi/pulumi/sdk/v3/go/auto/optup"
	"github.com/pulumi/pulumi/sdk/v3/go/common/workspace"
	"github.com/pulumi/pulumi/sdk/v3/go/pulumi"

	"openharness/internal/objstore"
)

// Provisioner creates, updates and removes a deployment's cloud resources.
type Provisioner interface {
	Up(ctx context.Context, p Plan, creds CloudCreds, log io.Writer) (Outputs, error)
	Destroy(ctx context.Context, deploymentID, region string, creds CloudCreds, log io.Writer) error
}

// CloudCreds are what the AWS provider needs to assume the connection's role.
type CloudCreds struct {
	RoleArn string
	Token   string // web identity token from our OIDC issuer
}

type pulumiProvisioner struct {
	backendURL string
	passphrase string
	workDir    string // token files

	backups *objstore.Store             // nil: state is only on this disk
	prog    func(p Plan) pulumi.RunFunc // tests replace the AWS program
}

const pulumiProject = "openharness-deployments"

func stackName(deploymentID string) string { return "dep-" + deploymentID }

func (pp *pulumiProvisioner) stack(ctx context.Context, deploymentID, region string, creds CloudCreds, prog func() Plan) (auto.Stack, func(), error) {
	if pp.passphrase == "" {
		return auto.Stack{}, nil, errors.New("PULUMI_CONFIG_PASSPHRASE is not set on the worker")
	}
	// Pulumi doesn't create the folder of a file:// backend itself.
	if dir, ok := strings.CutPrefix(pp.backendURL, "file://"); ok {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return auto.Stack{}, nil, err
		}
	}
	tokDir, err := os.MkdirTemp(pp.workDir, "tok-")
	if err != nil {
		return auto.Stack{}, nil, err
	}
	cleanup := func() { os.RemoveAll(tokDir) }
	tokFile := filepath.Join(tokDir, "token")
	if err := os.WriteFile(tokFile, []byte(creds.Token), 0o600); err != nil {
		cleanup()
		return auto.Stack{}, nil, err
	}
	newProgram := pp.prog
	if newProgram == nil {
		newProgram = program
	}
	run := newProgram(Plan{})
	if prog != nil {
		run = newProgram(prog())
	}
	s, err := auto.UpsertStackInlineSource(ctx, stackName(deploymentID), pulumiProject, run,
		auto.Project(workspace.Project{
			Name:    pulumiProject,
			Runtime: workspace.NewProjectRuntimeInfo("go", nil),
			Backend: &workspace.ProjectBackend{URL: pp.backendURL},
		}),
		auto.SecretsProvider("passphrase"),
		auto.EnvVars(map[string]string{
			"PULUMI_CONFIG_PASSPHRASE":                 pp.passphrase,
			"PULUMI_SKIP_UPDATE_CHECK":                 "true",
			"PULUMI_AUTOMATION_API_SKIP_VERSION_CHECK": "true",
			"AWS_ROLE_ARN":                             creds.RoleArn,
			"AWS_WEB_IDENTITY_TOKEN_FILE":              tokFile,
			"AWS_ROLE_SESSION_NAME":                    "openharness-" + strings.ReplaceAll(deploymentID, "-", "")[:16],
			"AWS_REGION":                               region,
			// Never fall back to whatever credentials the worker host has.
			"AWS_SDK_LOAD_CONFIG":         "0",
			"AWS_EC2_METADATA_DISABLED":   "true",
			"AWS_SHARED_CREDENTIALS_FILE": "/dev/null",
			"AWS_CONFIG_FILE":             "/dev/null",
		}),
	)
	if err != nil {
		cleanup()
		return auto.Stack{}, nil, fmt.Errorf("open stack: %w", err)
	}
	if err := s.SetConfig(ctx, "aws:region", auto.ConfigValue{Value: region}); err != nil {
		cleanup()
		return auto.Stack{}, nil, err
	}
	if err := pp.restoreState(ctx, s, deploymentID); err != nil {
		cleanup()
		return auto.Stack{}, nil, err
	}
	return s, cleanup, nil
}

func (pp *pulumiProvisioner) Up(ctx context.Context, p Plan, creds CloudCreds, log io.Writer) (Outputs, error) {
	s, cleanup, err := pp.stack(ctx, p.DeploymentID, p.Region, creds, func() Plan { return p })
	if err != nil {
		return Outputs{}, err
	}
	defer cleanup()
	res, err := s.Up(ctx, optup.ProgressStreams(log), optup.ErrorProgressStreams(log))
	pp.saveState(ctx, s, p.DeploymentID)
	if err != nil {
		return Outputs{}, cloudError(err)
	}
	get := func(k string) string {
		if v, ok := res.Outputs[k]; ok {
			if s, ok := v.Value.(string); ok {
				return s
			}
		}
		return ""
	}
	return Outputs{
		InstanceID: get("instanceId"), PublicIP: get("publicIp"),
		PlatformSecretARN: get("platformSecretArn"), CustomerSecretARN: get("customerSecretArn"),
		CustomerSecretName: get("customerSecretName"),
	}, nil
}

func (pp *pulumiProvisioner) Destroy(ctx context.Context, deploymentID, region string, creds CloudCreds, log io.Writer) error {
	s, cleanup, err := pp.stack(ctx, deploymentID, region, creds, nil)
	if err != nil {
		return err
	}
	defer cleanup()
	if _, err := s.Destroy(ctx, optdestroy.ProgressStreams(log), optdestroy.ErrorProgressStreams(log)); err != nil {
		pp.saveState(ctx, s, deploymentID)
		return cloudError(err)
	}
	if err := s.Workspace().RemoveStack(ctx, stackName(deploymentID)); err != nil {
		return err
	}
	if pp.backups != nil {
		return pp.backups.Delete(ctx, stateKey(deploymentID))
	}
	return nil
}

// cloudError keeps the useful part of a Pulumi failure (the provider's
// error lines), not the whole engine transcript.
func cloudError(err error) error {
	msg := err.Error()
	var lines []string
	for _, l := range strings.Split(msg, "\n") {
		l = strings.TrimSpace(l)
		if strings.Contains(l, "error:") || strings.Contains(l, "api error") || strings.Contains(l, "StatusCode") {
			lines = append(lines, l)
		}
	}
	if len(lines) == 0 {
		if len(msg) > 600 {
			msg = msg[len(msg)-600:]
		}
		return errors.New(msg)
	}
	out := strings.Join(lines, " | ")
	if len(out) > 800 {
		out = out[:800]
	}
	return errors.New(out)
}
