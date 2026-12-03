package main

// Authorization for the control-plane API: one deny-by-default function,
// checked on every request after authentication. Role membership comes from
// the database (never from the token), so a role change or removal takes
// effect on the next request.
//
// This mirrors the app-level resources in apps/web/src/lib/permissions.ts;
// TestPermissionsMatchWeb fails if the two drift.

type Action string

const (
	HarnessRead      Action = "harness:read"
	HarnessWrite     Action = "harness:write"
	HarnessBuild     Action = "harness:build"
	DeploymentRead   Action = "deployment:read"
	DeploymentDeploy Action = "deployment:deploy"
	DeploymentProd   Action = "deployment:deployProduction"
	ConnectionManage Action = "connection:manage"
	BillingManage    Action = "billing:manage"
	AuditRead        Action = "audit:read"
)

var allActions = []Action{
	HarnessRead, HarnessWrite, HarnessBuild,
	DeploymentRead, DeploymentDeploy, DeploymentProd,
	ConnectionManage, BillingManage, AuditRead,
}

var rolePermissions = map[string]map[Action]bool{
	"owner": set(HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy, DeploymentProd,
		ConnectionManage, BillingManage, AuditRead),
	"admin": set(HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy, DeploymentProd,
		ConnectionManage, AuditRead),
	"developer": set(HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy),
	"viewer":    set(HarnessRead, DeploymentRead),
	"billing":   set(BillingManage),
}

func set(actions ...Action) map[Action]bool {
	m := make(map[Action]bool, len(actions))
	for _, a := range actions {
		m[a] = true
	}
	return m
}

// authorize reports whether role may perform action. Unknown roles and
// unknown actions are denied.
func authorize(role string, action Action) bool {
	return rolePermissions[role][action]
}
