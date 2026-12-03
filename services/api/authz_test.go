package main

import (
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"
)

func TestAuthorizeMatrix(t *testing.T) {
	// Every role × action pair, written out so a change is a visible diff.
	want := map[string][]Action{
		"owner":     {HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy, DeploymentProd, ConnectionManage, BillingManage, AuditRead},
		"admin":     {HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy, DeploymentProd, ConnectionManage, AuditRead},
		"developer": {HarnessRead, HarnessWrite, HarnessBuild, DeploymentRead, DeploymentDeploy},
		"viewer":    {HarnessRead, DeploymentRead},
		"billing":   {BillingManage},
		"":          {},
		"superuser": {},
	}
	for role, allowed := range want {
		allow := set(allowed...)
		for _, a := range allActions {
			if got := authorize(role, a); got != allow[a] {
				t.Errorf("authorize(%q, %s) = %v, want %v", role, a, got, allow[a])
			}
		}
	}
	if authorize("owner", "harness:delete-everything") {
		t.Error("unknown action allowed")
	}
}

// TestPermissionsMatchWeb parses apps/web/src/lib/permissions.ts and checks
// that the app-level resources match this package's table.
func TestPermissionsMatchWeb(t *testing.T) {
	src, err := os.ReadFile("../../apps/web/src/lib/permissions.ts")
	if err != nil {
		t.Skipf("web source not available: %v", err)
	}
	body := string(src)
	start := strings.Index(body, "export const roles = {")
	if start < 0 {
		t.Fatal("roles table not found in permissions.ts")
	}
	body = body[start:]
	body = body[:strings.Index(body, "\n};")]

	appResources := map[string]bool{"harness": true, "deployment": true, "connection": true, "billing": true, "audit": true}
	roleRe := regexp.MustCompile(`(?m)^  (\w+): ac\.newRole\(\{$`)
	lineRe := regexp.MustCompile(`(?m)^    (\w+): \[([^\]]*)\],$`)
	actionRe := regexp.MustCompile(`"(\w+)"`)

	web := map[string][]string{}
	locs := roleRe.FindAllStringSubmatchIndex(body, -1)
	for i, loc := range locs {
		role := body[loc[2]:loc[3]]
		end := len(body)
		if i+1 < len(locs) {
			end = locs[i+1][0]
		}
		var actions []string
		for _, m := range lineRe.FindAllStringSubmatch(body[loc[1]:end], -1) {
			if !appResources[m[1]] {
				continue
			}
			for _, a := range actionRe.FindAllStringSubmatch(m[2], -1) {
				actions = append(actions, m[1]+":"+a[1])
			}
		}
		sort.Strings(actions)
		web[role] = actions
	}
	if len(web) != len(rolePermissions) {
		t.Fatalf("web roles %v, go roles %d", keys(web), len(rolePermissions))
	}
	for role, perms := range rolePermissions {
		var goActions []string
		for a := range perms {
			goActions = append(goActions, string(a))
		}
		sort.Strings(goActions)
		if strings.Join(goActions, ",") != strings.Join(web[role], ",") {
			t.Errorf("role %s:\n  go:  %v\n  web: %v", role, goActions, web[role])
		}
	}
}

func keys(m map[string][]string) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
