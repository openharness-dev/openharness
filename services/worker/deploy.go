package main

// The deploy state machine. A job brings one deployment to its desired
// state; every step is idempotent, so a retry continues from whatever
// exists. Failures the user must act on (AWS errors, a bad spec, a timeout)
// mark the deployment failed with the step and the reason; infrastructure
// hiccups on our side return an error so River retries the job.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/riverqueue/river"
)

// DeploymentJob matches the API's job args (services/api/jobs.go).
type DeploymentJob struct {
	OrgID        string `json:"orgId"`
	DeploymentID string `json:"deploymentId"`
	Action       string `json:"action"` // deploy | destroy | sync_secret
}

func (DeploymentJob) Kind() string { return "deployment" }

// instanceArch mirrors the API's Starter instance types.
var instanceArch = map[string]string{
	"t3.micro": "amd64", "t3.small": "amd64", "t3.medium": "amd64",
	"t4g.micro": "arm64", "t4g.small": "arm64", "t4g.medium": "arm64",
}

type deployer struct {
	store     store
	prov      Provisioner
	dns       DNS // nil: hostnames are <ip>.sslip.io
	builder   Builder
	minter    Minter
	health    func(ctx context.Context, url string) error
	siteURL   string // where instances download binaries and send heartbeats
	runDomain string
	log       *slog.Logger
	healthFor time.Duration
}

type DeploymentWorker struct {
	river.WorkerDefaults[DeploymentJob]
	d *deployer
}

func (w *DeploymentWorker) Timeout(*river.Job[DeploymentJob]) time.Duration { return 40 * time.Minute }

func (w *DeploymentWorker) Work(ctx context.Context, job *river.Job[DeploymentJob]) error {
	return w.d.run(ctx, job.Args)
}

// userError is a failure to show on the deployment, not to retry.
type userError struct{ step, msg string }

func (e userError) Error() string { return e.step + ": " + e.msg }

func fail(step string, err error) error { return userError{step, err.Error()} }

func (d *deployer) run(ctx context.Context, job DeploymentJob) error {
	dep, err := d.store.load(ctx, job.OrgID, job.DeploymentID)
	if errors.Is(err, errNotFound) {
		d.log.Warn("job for a missing deployment", "deployment", job.DeploymentID)
		return nil
	}
	if err != nil {
		return err
	}
	switch job.Action {
	case "deploy":
		if dep.Status == "destroying" || dep.Status == "destroyed" {
			return nil
		}
		err = d.deploy(ctx, dep, false)
	case "sync_secret":
		if dep.Status != "active" {
			return nil // a pending or running deploy writes the current keys anyway
		}
		err = d.deploy(ctx, dep, true)
	case "destroy":
		if dep.Status == "destroyed" {
			return nil
		}
		err = d.destroy(ctx, dep)
	default:
		d.log.Error("unknown job action", "action", job.Action)
		return nil
	}
	var ue userError
	if errors.As(err, &ue) {
		status := "failed"
		if job.Action == "sync_secret" {
			status = "active" // the agent keeps running with the previous keys
		}
		d.log.Warn("deployment step failed", "deployment", dep.ID, "step", ue.step, "err", ue.msg)
		return d.store.update(ctx, dep.OrgID, dep.ID, status, ue.Error(), "failed", ue.Error(), nil, nil)
	}
	return err
}

func (d *deployer) hostname(slug string) string {
	if d.dns == nil {
		return ""
	}
	return slug + "." + d.runDomain
}

// deploySpec adjusts a saved spec for a deployment: the agent listens on
// loopback behind Caddy and requires one of the endpoint keys.
func deploySpec(raw json.RawMessage) (json.RawMessage, error) {
	var s map[string]any
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, err
	}
	srv, _ := s["server"].(map[string]any)
	if srv == nil {
		srv = map[string]any{}
	}
	srv["host"] = "127.0.0.1"
	srv["port"] = 8080
	srv["authMode"] = "bearer"
	srv["apiKeyEnv"] = "OPENHARNESS_ENDPOINT_KEYS"
	s["server"] = srv
	return json.Marshal(s)
}

var envRefRe = regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*)\}`)

// customerEnv lists the env vars the agent reads that the customer must
// provide: model and fallback key variables and ${VAR} references.
func customerEnv(raw json.RawMessage) []string {
	seen := map[string]bool{}
	var s struct {
		Model struct {
			APIKeyEnv string `json:"apiKeyEnv"`
			Fallbacks []struct {
				APIKeyEnv string `json:"apiKeyEnv"`
			} `json:"fallbacks"`
		} `json:"model"`
	}
	_ = json.Unmarshal(raw, &s)
	add := func(n string) {
		if n != "" && !strings.HasPrefix(n, "OPENHARNESS_") {
			seen[n] = true
		}
	}
	add(s.Model.APIKeyEnv)
	for _, f := range s.Model.Fallbacks {
		add(f.APIKeyEnv)
	}
	for _, m := range envRefRe.FindAllStringSubmatch(string(raw), -1) {
		add(m[1])
	}
	out := make([]string, 0, len(seen))
	for n := range seen {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

func connShort(id string) string {
	s := strings.ReplaceAll(id, "-", "")
	if len(s) > 12 {
		s = s[len(s)-12:]
	}
	return s
}

func (d *deployer) creds(ctx context.Context, dep deployment) (CloudCreds, error) {
	if dep.RoleArn == "" {
		return CloudCreds{}, fail("connect", errors.New("the AWS connection has no verified role"))
	}
	tok, err := d.minter.Mint(ctx, "org:"+dep.OrgID+":connection:"+dep.ConnectionID)
	if err != nil {
		return CloudCreds{}, err // ours: retry
	}
	return CloudCreds{RoleArn: dep.RoleArn, Token: tok}, nil
}

func (d *deployer) deploy(ctx context.Context, dep deployment, keysOnly bool) error {
	arch := instanceArch[dep.InstanceType]
	if arch == "" {
		return fail("plan", fmt.Errorf("instance type %s is not offered", dep.InstanceType))
	}
	if !keysOnly {
		if err := d.store.update(ctx, dep.OrgID, dep.ID, "provisioning", "Building the agent", "provisioning", "build for linux/"+arch, nil, nil); err != nil {
			return err
		}
	}
	spec, err := deploySpec(dep.Spec)
	if err != nil {
		return fail("build", err)
	}
	path, sum, err := d.builder.Build(ctx, spec, arch)
	if err != nil {
		return fail("build", err)
	}
	token, err := d.store.newDeploymentToken(ctx, dep.OrgID, dep.ID)
	if err != nil {
		return err
	}
	keys := make([]string, len(dep.KeyHashes))
	for i, h := range dep.KeyHashes {
		keys[i] = "sha256:" + h
	}
	plan := Plan{
		OrgID: dep.OrgID, DeploymentID: dep.ID, ConnectionID: dep.ConnectionID,
		ConnShort: connShort(dep.ConnectionID), Slug: dep.Slug,
		Region: dep.Region, InstanceType: dep.InstanceType, Arch: arch,
		BinaryURL: strings.TrimRight(d.siteURL, "/") + path, BinarySHA256: sum,
		Hostname: d.hostname(dep.Slug),
		PlatformSecret: map[string]string{
			"OPENHARNESS_ENDPOINT_KEYS":    strings.Join(keys, ","),
			"OPENHARNESS_HEARTBEAT_URL":    strings.TrimRight(d.siteURL, "/") + "/api/agents/heartbeat",
			"OPENHARNESS_DEPLOYMENT_TOKEN": token,
		},
		CustomerEnv:  customerEnv(dep.Spec),
		KeepInstance: keysOnly,
	}
	creds, err := d.creds(ctx, dep)
	if err != nil {
		return err
	}
	if !keysOnly {
		if err := d.store.update(ctx, dep.OrgID, dep.ID, "provisioning", "Creating resources in AWS", "", "", nil, nil); err != nil {
			return err
		}
	}
	out, err := d.prov.Up(ctx, plan, creds, logWriter{d.log, dep.ID})
	if err != nil {
		return fail("provision", err)
	}
	out.CustomerEnv = plan.CustomerEnv
	if keysOnly {
		return d.store.event(ctx, dep.OrgID, dep.ID, "keys_synced", "endpoint keys updated in the deployment's secret")
	}
	if out.PublicIP == "" {
		return fail("provision", errors.New("the instance has no public IP (does the default VPC's subnet assign one?)"))
	}
	host := plan.Hostname
	if host == "" {
		host = strings.ReplaceAll(out.PublicIP, ".", "-") + ".sslip.io"
	} else if err := d.dns.Upsert(ctx, host, out.PublicIP); err != nil {
		return fail("dns", err)
	}
	endpoint := "https://" + host + "/v1"
	if err := d.store.update(ctx, dep.OrgID, dep.ID, "provisioning", "Waiting for the agent to answer", "provisioned",
		out.InstanceID+" at "+out.PublicIP, &endpoint, &out); err != nil {
		return err
	}
	hctx, cancel := context.WithTimeout(ctx, d.healthFor)
	defer cancel()
	if err := d.health(hctx, "https://"+host+"/healthz"); err != nil {
		return fail("health", fmt.Errorf("no answer from %s within %s: %w (see /var/log/openharness-setup.log on the instance)", host, d.healthFor, err))
	}
	msg := "Running"
	if len(plan.CustomerEnv) > 0 {
		msg = "Running; set " + strings.Join(plan.CustomerEnv, ", ") + " in " + out.CustomerSecretName
	}
	return d.store.update(ctx, dep.OrgID, dep.ID, "active", msg, "active", endpoint, nil, nil)
}

func (d *deployer) destroy(ctx context.Context, dep deployment) error {
	if err := d.store.update(ctx, dep.OrgID, dep.ID, "destroying", "Removing resources from AWS", "", "", nil, nil); err != nil {
		return err
	}
	creds, err := d.creds(ctx, dep)
	if err != nil {
		return err
	}
	if err := d.prov.Destroy(ctx, dep.ID, dep.Region, creds, logWriter{d.log, dep.ID}); err != nil {
		return userError{"destroy", err.Error()}
	}
	if h := d.hostname(dep.Slug); h != "" {
		if err := d.dns.Delete(ctx, h); err != nil {
			return fail("dns", err)
		}
	}
	if err := d.store.dropTokens(ctx, dep.ID); err != nil {
		return err
	}
	return d.store.update(ctx, dep.OrgID, dep.ID, "destroyed", "Removed", "destroyed", "all resources deleted", nil, nil)
}

// waitHealthy polls url until it answers 200 or ctx ends.
func waitHealthy(client *http.Client) func(ctx context.Context, url string) error {
	return func(ctx context.Context, url string) error {
		var last error = errors.New("not reachable yet")
		for {
			req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
			res, err := client.Do(req)
			if err == nil {
				io.Copy(io.Discard, io.LimitReader(res.Body, 4096))
				res.Body.Close()
				if res.StatusCode == 200 {
					return nil
				}
				last = fmt.Errorf("HTTP %d", res.StatusCode)
			} else {
				last = err
			}
			select {
			case <-ctx.Done():
				return last
			case <-time.After(10 * time.Second):
			}
		}
	}
}

// logWriter sends Pulumi's progress to the worker log, tagged with the deployment.
type logWriter struct {
	log *slog.Logger
	id  string
}

func (w logWriter) Write(p []byte) (int, error) {
	for _, line := range strings.Split(strings.TrimRight(string(p), "\n"), "\n") {
		if strings.TrimSpace(line) != "" {
			w.log.Info("pulumi", "deployment", w.id, "line", line)
		}
	}
	return len(p), nil
}
