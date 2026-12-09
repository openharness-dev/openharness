package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Starter-tier instance types (Phase 2): small burstable instances. The
// t4g family is ARM (Graviton); the worker builds the matching binary.
var instanceTypes = map[string]string{
	"t3.micro": "amd64", "t3.small": "amd64", "t3.medium": "amd64",
	"t4g.micro": "arm64", "t4g.small": "arm64", "t4g.medium": "arm64",
}

// requireDeploys answers 503 until the database, job queue and OIDC issuer
// are configured.
func (s *Server) requireDeploys(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.deploys == nil || s.jobs == nil || s.oidc == nil {
			writeError(w, http.StatusServiceUnavailable, "unavailable", "cloud deployments are not configured on this server")
			return
		}
		next(w, r)
	}
}

// orgRole resolves {orgId} for a member and returns their role; non-members
// get 404.
func (s *Server) orgRole(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	orgID := r.PathValue("orgId")
	if !idPattern.MatchString(orgID) {
		writeError(w, http.StatusNotFound, "not_found", "no such organization")
		return "", "", false
	}
	role, err := s.store.RoleOf(r.Context(), orgID, claimsFrom(r.Context()).Subject)
	if err != nil {
		s.internalError(w, r, "look up role", err)
		return "", "", false
	}
	if role == "" {
		writeError(w, http.StatusNotFound, "not_found", "no such organization")
		return "", "", false
	}
	return orgID, role, true
}

// deployAction is the permission a change to an environment needs:
// production is owners and admins only.
func deployAction(env string) Action {
	if env == "production" {
		return DeploymentProd
	}
	return DeploymentDeploy
}

func (s *Server) deployError(w http.ResponseWriter, r *http.Request, what string, err error) {
	switch {
	case errors.Is(err, errNotFound):
		writeError(w, http.StatusNotFound, "not_found", "no such connection, harness or deployment")
	case errors.Is(err, errNameTaken):
		writeError(w, http.StatusConflict, "name_taken", "another connection in this organization has that name")
	case errors.Is(err, errInUse):
		writeError(w, http.StatusConflict, "in_use", "remove the deployments using this first (or revoke keys: at most 20 active)")
	case errors.Is(err, errNotVerified):
		writeError(w, http.StatusConflict, "connection_not_verified", "finish connecting this AWS account first")
	case errors.Is(err, errNoVersion):
		writeError(w, http.StatusConflict, "no_version", "point this environment at a version before deploying it")
	case errors.Is(err, errAlreadyDeployed):
		writeError(w, http.StatusConflict, "already_deployed", "this environment already has a deployment; remove it first")
	case errors.Is(err, errNotFailed):
		writeError(w, http.StatusConflict, "not_failed", "only a failed deployment can be retried")
	case errors.Is(err, errGone):
		writeError(w, http.StatusConflict, "gone", "this deployment is being removed or was removed")
	default:
		s.internalError(w, r, what, err)
	}
}

// ------------------------------------------------------------------ connections

func (s *Server) listConnections(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, DeploymentRead)
	if !ok {
		return
	}
	list, err := s.deploys.ListConnections(r.Context(), orgID)
	if err != nil {
		s.deployError(w, r, "list connections", err)
		return
	}
	if list == nil {
		list = []Connection{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connections": list, "issuer": s.oidc.Issuer()})
}

func (s *Server) createConnection(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, ConnectionManage)
	if !ok {
		return
	}
	var body struct {
		Name          string `json:"name"`
		AccountID     string `json:"accountId"`
		DefaultRegion string `json:"defaultRegion"`
	}
	if !decode(w, r, &body) {
		return
	}
	name, okName := cleanName(body.Name)
	switch {
	case !okName:
		writeError(w, http.StatusBadRequest, "bad_request", "name is required (at most 64 characters)")
		return
	case !awsAccountRe.MatchString(body.AccountID):
		writeError(w, http.StatusBadRequest, "bad_request", "accountId must be the 12-digit AWS account id")
		return
	case !awsRegionRe.MatchString(body.DefaultRegion):
		writeError(w, http.StatusBadRequest, "bad_request", "defaultRegion must be an AWS region such as us-east-1")
		return
	}
	c, err := s.deploys.CreateConnection(r.Context(), orgID, actor(r), name, body.AccountID, body.DefaultRegion)
	if err != nil {
		s.deployError(w, r, "create connection", err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (s *Server) connectionAccess(w http.ResponseWriter, r *http.Request, action Action) (string, string, bool) {
	orgID, ok := s.orgAccess(w, r, action)
	if !ok {
		return "", "", false
	}
	id := r.PathValue("connectionId")
	if !idPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "not_found", "no such connection")
		return "", "", false
	}
	return orgID, id, true
}

// connectionTemplate returns the CloudFormation template for a connection.
func (s *Server) connectionTemplate(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.connectionAccess(w, r, ConnectionManage)
	if !ok {
		return
	}
	c, err := s.deploys.GetConnection(r.Context(), orgID, id)
	if err != nil {
		s.deployError(w, r, "get connection", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"template":  renderCFN(s.oidc, orgID, c),
		"filename":  "openharness-" + connectionShort(c.ID) + ".yaml",
		"stackName": "openharness-" + connectionShort(c.ID),
		"issuer":    s.oidc.Issuer(),
		"subject":   connectionSubject(orgID, c.ID),
	})
}

// verifyConnection takes the role ARN from the stack's output, assumes it
// with a fresh token and records the result.
func (s *Server) verifyConnection(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.connectionAccess(w, r, ConnectionManage)
	if !ok {
		return
	}
	var body struct {
		RoleArn string `json:"roleArn"`
	}
	if !decode(w, r, &body) {
		return
	}
	body.RoleArn = strings.TrimSpace(body.RoleArn)
	m := awsRoleArnRe.FindStringSubmatch(body.RoleArn)
	if m == nil {
		writeError(w, http.StatusBadRequest, "bad_request", "roleArn must look like arn:aws:iam::123456789012:role/OpenHarnessDeployer-…")
		return
	}
	c, err := s.deploys.GetConnection(r.Context(), orgID, id)
	if err != nil {
		s.deployError(w, r, "get connection", err)
		return
	}
	checkErr, err := s.checkRole(r.Context(), orgID, c, body.RoleArn, m[1])
	if err != nil {
		s.internalError(w, r, "mint token", err)
		return
	}
	c, err = s.deploys.RecordConnectionCheck(r.Context(), orgID, id, actor(r), body.RoleArn, checkErr)
	if err != nil {
		s.deployError(w, r, "record check", err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// checkRole assumes roleArn with a fresh token for this connection and makes
// a read-only call in its default region. checkErr is the user-facing reason
// it failed (nil when it worked); err is an internal failure.
func (s *Server) checkRole(ctx context.Context, orgID string, c Connection, roleArn, roleAccount string) (checkErr, err error) {
	if roleAccount != c.AccountID {
		return errors.New("that role is in account " + roleAccount + ", not " + c.AccountID), nil
	}
	token, err := s.oidc.Mint(connectionSubject(orgID, c.ID), "sts.amazonaws.com", 5*time.Minute)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	account, err := s.cloud.VerifyAWS(ctx, roleArn, c.DefaultRegion, token)
	switch {
	case err != nil:
		return err, nil
	case account != c.AccountID:
		return errors.New("AWS reported account " + account + ", not " + c.AccountID), nil
	}
	return nil, nil
}

// updateConnection renames a connection or changes its default region. The
// role doesn't depend on the region, so after a region change the existing
// role is checked again there straight away (no new stack needed).
func (s *Server) updateConnection(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.connectionAccess(w, r, ConnectionManage)
	if !ok {
		return
	}
	var body struct {
		Name          *string `json:"name"`
		DefaultRegion *string `json:"defaultRegion"`
	}
	if !decode(w, r, &body) {
		return
	}
	c, err := s.deploys.GetConnection(r.Context(), orgID, id)
	if err != nil {
		s.deployError(w, r, "get connection", err)
		return
	}
	name, region := c.Name, c.DefaultRegion
	if body.Name != nil {
		n, ok := cleanName(*body.Name)
		if !ok {
			writeError(w, http.StatusBadRequest, "bad_request", "name is required (at most 64 characters)")
			return
		}
		name = n
	}
	if body.DefaultRegion != nil {
		if !awsRegionRe.MatchString(*body.DefaultRegion) {
			writeError(w, http.StatusBadRequest, "bad_request", "defaultRegion must be an AWS region such as us-east-1")
			return
		}
		region = *body.DefaultRegion
	}
	regionChanged := region != c.DefaultRegion
	c, err = s.deploys.UpdateConnection(r.Context(), orgID, id, actor(r), name, region)
	if err != nil {
		s.deployError(w, r, "update connection", err)
		return
	}
	if regionChanged && c.RoleArn != nil {
		if m := awsRoleArnRe.FindStringSubmatch(*c.RoleArn); m != nil {
			checkErr, err := s.checkRole(r.Context(), orgID, c, *c.RoleArn, m[1])
			if err != nil {
				s.internalError(w, r, "mint token", err)
				return
			}
			if c, err = s.deploys.RecordConnectionCheck(r.Context(), orgID, id, actor(r), *c.RoleArn, checkErr); err != nil {
				s.deployError(w, r, "record check", err)
				return
			}
		}
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *Server) deleteConnection(w http.ResponseWriter, r *http.Request) {
	orgID, id, ok := s.connectionAccess(w, r, ConnectionManage)
	if !ok {
		return
	}
	if err := s.deploys.DeleteConnection(r.Context(), orgID, id, actor(r)); err != nil {
		s.deployError(w, r, "delete connection", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ------------------------------------------------------------------ deployments

func (s *Server) createDeployment(w http.ResponseWriter, r *http.Request) {
	orgID, role, ok := s.orgRole(w, r)
	if !ok {
		return
	}
	harnessID := r.PathValue("id")
	var body struct {
		Environment  string `json:"environment"`
		ConnectionID string `json:"connectionId"`
		Region       string `json:"region"`
		InstanceType string `json:"instanceType"`
	}
	if !decode(w, r, &body) {
		return
	}
	switch {
	case !environments[body.Environment]:
		writeError(w, http.StatusBadRequest, "bad_request", "environment must be dev, staging or production")
		return
	case !authorize(role, deployAction(body.Environment)):
		writeError(w, http.StatusForbidden, "forbidden", "your role does not allow deploying to "+body.Environment)
		return
	case !idPattern.MatchString(harnessID) || !idPattern.MatchString(body.ConnectionID):
		writeError(w, http.StatusNotFound, "not_found", "no such harness or connection")
		return
	case !awsRegionRe.MatchString(body.Region):
		writeError(w, http.StatusBadRequest, "bad_request", "region must be an AWS region such as us-east-1")
		return
	case instanceTypes[body.InstanceType] == "":
		writeError(w, http.StatusBadRequest, "bad_request", "instanceType must be one of t3.micro, t3.small, t3.medium, t4g.micro, t4g.small, t4g.medium")
		return
	}
	d, key, err := s.deploys.CreateDeployment(r.Context(), orgID, actor(r), DeploymentInput{
		HarnessID: harnessID, Environment: body.Environment, ConnectionID: body.ConnectionID,
		Region: body.Region, InstanceType: body.InstanceType,
	}, s.runDomain, s.jobs)
	if err != nil {
		s.deployError(w, r, "create deployment", err)
		return
	}
	s.waker.Wake()
	writeJSON(w, http.StatusCreated, map[string]any{"deployment": d, "apiKey": key})
}

func (s *Server) listDeployments(w http.ResponseWriter, r *http.Request) {
	orgID, ok := s.orgAccess(w, r, DeploymentRead)
	if !ok {
		return
	}
	harnessID := r.PathValue("id") // set on the per-harness route
	if harnessID != "" && !idPattern.MatchString(harnessID) {
		writeError(w, http.StatusNotFound, "not_found", "no such harness")
		return
	}
	list, err := s.deploys.ListDeployments(r.Context(), orgID, harnessID)
	if err != nil {
		s.deployError(w, r, "list deployments", err)
		return
	}
	if list == nil {
		list = []Deployment{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"deployments": list})
}

// deploymentAccess loads a deployment for a member who may read it, and
// checks action against its environment when change is true.
func (s *Server) deploymentAccess(w http.ResponseWriter, r *http.Request, change bool) (string, DeploymentDetail, bool) {
	orgID, role, ok := s.orgRole(w, r)
	if !ok {
		return "", DeploymentDetail{}, false
	}
	if !authorize(role, DeploymentRead) {
		writeError(w, http.StatusForbidden, "forbidden", "your role does not allow this")
		return "", DeploymentDetail{}, false
	}
	id := r.PathValue("deploymentId")
	if !idPattern.MatchString(id) {
		writeError(w, http.StatusNotFound, "not_found", "no such deployment")
		return "", DeploymentDetail{}, false
	}
	d, err := s.deploys.GetDeployment(r.Context(), orgID, id)
	if err != nil {
		s.deployError(w, r, "get deployment", err)
		return "", DeploymentDetail{}, false
	}
	if change && !authorize(role, deployAction(d.Environment)) {
		writeError(w, http.StatusForbidden, "forbidden", "your role does not allow changing "+d.Environment+" deployments")
		return "", DeploymentDetail{}, false
	}
	return orgID, d, true
}

func (s *Server) getDeployment(w http.ResponseWriter, r *http.Request) {
	if _, d, ok := s.deploymentAccess(w, r, false); ok {
		writeJSON(w, http.StatusOK, d)
	}
}

func (s *Server) destroyDeployment(w http.ResponseWriter, r *http.Request) {
	orgID, d, ok := s.deploymentAccess(w, r, true)
	if !ok {
		return
	}
	if err := s.deploys.DestroyDeployment(r.Context(), orgID, d.ID, actor(r), s.jobs); err != nil {
		s.deployError(w, r, "destroy deployment", err)
		return
	}
	s.waker.Wake()
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) retryDeployment(w http.ResponseWriter, r *http.Request) {
	orgID, d, ok := s.deploymentAccess(w, r, true)
	if !ok {
		return
	}
	if err := s.deploys.RetryDeployment(r.Context(), orgID, d.ID, actor(r), s.jobs); err != nil {
		s.deployError(w, r, "retry deployment", err)
		return
	}
	s.waker.Wake()
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) createEndpointKey(w http.ResponseWriter, r *http.Request) {
	orgID, d, ok := s.deploymentAccess(w, r, true)
	if !ok {
		return
	}
	var body struct {
		Label string `json:"label"`
	}
	if !decode(w, r, &body) {
		return
	}
	label, okLabel := cleanName(body.Label)
	if !okLabel {
		writeError(w, http.StatusBadRequest, "bad_request", "label is required (at most 64 characters)")
		return
	}
	k, plain, err := s.deploys.CreateEndpointKey(r.Context(), orgID, d.ID, actor(r), label, s.jobs)
	if err != nil {
		s.deployError(w, r, "create key", err)
		return
	}
	s.waker.Wake()
	writeJSON(w, http.StatusCreated, map[string]any{"key": k, "apiKey": plain})
}

func (s *Server) revokeEndpointKey(w http.ResponseWriter, r *http.Request) {
	orgID, d, ok := s.deploymentAccess(w, r, true)
	if !ok {
		return
	}
	keyID := r.PathValue("keyId")
	if !idPattern.MatchString(keyID) {
		writeError(w, http.StatusNotFound, "not_found", "no such key")
		return
	}
	if err := s.deploys.RevokeEndpointKey(r.Context(), orgID, d.ID, keyID, actor(r), s.jobs); err != nil {
		s.deployError(w, r, "revoke key", err)
		return
	}
	s.waker.Wake()
	w.WriteHeader(http.StatusNoContent)
}

// ------------------------------------------------------------------ agent heartbeats

// heartbeat is called by deployed agents (through the web app's
// /api/agents/heartbeat), authenticated by their deployment token.
func (s *Server) heartbeat(w http.ResponseWriter, r *http.Request) {
	if s.deploys == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "not configured")
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || !strings.HasPrefix(token, "ohd_") || len(token) > 200 {
		writeError(w, http.StatusUnauthorized, "unauthenticated", "deployment token required")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad_request", "unreadable body")
		return
	}
	var hb Heartbeat
	if err := json.Unmarshal(raw, &hb); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request", "invalid JSON body")
		return
	}
	const maxCount = 1 << 40
	if hb.Requests < 0 || hb.Errors < 0 || hb.TokensIn < 0 || hb.TokensOut < 0 ||
		hb.Requests > maxCount || hb.TokensIn > maxCount || hb.TokensOut > maxCount || hb.Errors > hb.Requests ||
		len(hb.LatencyMs) != len(latencyBucketsMs)+1 || len(hb.Version) > 64 || len(hb.InstanceID) > 128 {
		writeError(w, http.StatusBadRequest, "bad_request", "heartbeat fields out of range")
		return
	}
	for _, n := range hb.LatencyMs {
		if n < 0 || n > maxCount {
			writeError(w, http.StatusBadRequest, "bad_request", "heartbeat fields out of range")
			return
		}
	}
	err = s.deploys.RecordHeartbeat(r.Context(), sha256Hex(token), hb)
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, errNotFound), errors.Is(err, errGone):
		writeError(w, http.StatusUnauthorized, "unauthenticated", "unknown or retired deployment token")
	case errors.Is(err, errHeartbeatTooSoon):
		w.Header().Set("Retry-After", "30")
		writeError(w, http.StatusTooManyRequests, "rate_limited", "heartbeats at most every 20 seconds")
	default:
		s.internalError(w, r, "record heartbeat", err)
	}
}

// ------------------------------------------------------------------ worker

var connectionSubjectRe = regexp.MustCompile(`^org:[0-9a-f-]{36}:connection:[0-9a-f-]{36}$`)

// mintForWorker gives the deploy worker a 5-minute token for one
// connection, so the OIDC signing key stays in this service. Internal only
// (the web app does not forward /internal), with its own shared token.
func (s *Server) mintForWorker(w http.ResponseWriter, r *http.Request) {
	if s.oidc == nil || s.workerToken == "" {
		writeError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	got, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if subtle.ConstantTimeCompare([]byte(got), []byte(s.workerToken)) != 1 {
		writeError(w, http.StatusNotFound, "not_found", "no such route")
		return
	}
	var body struct {
		Subject string `json:"subject"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !connectionSubjectRe.MatchString(body.Subject) {
		writeError(w, http.StatusBadRequest, "bad_request", "subject must be org:<id>:connection:<id>")
		return
	}
	tok, err := s.oidc.Mint(body.Subject, "sts.amazonaws.com", 5*time.Minute)
	if err != nil {
		s.internalError(w, r, "mint token", err)
		return
	}
	s.log.Info("minted cloud token for worker", "subject", body.Subject)
	writeJSON(w, http.StatusOK, map[string]any{"token": tok})
}
