package main

import (
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
	"sync"
	"testing"

	"github.com/pulumi/pulumi/sdk/v3/go/common/resource"
	"github.com/pulumi/pulumi/sdk/v3/go/pulumi"
)

// mocks records every resource the program declares, without AWS.
type mocks struct {
	mu        sync.Mutex
	resources map[string]resource.PropertyMap // by "type::name"
	ignored   map[string][]string             // IgnoreChanges, same keys
}

func (m *mocks) NewResource(args pulumi.MockResourceArgs) (string, resource.PropertyMap, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.resources[args.TypeToken+"::"+args.Name] = args.Inputs
	if m.ignored != nil {
		m.ignored[args.TypeToken+"::"+args.Name] = args.RegisterRPC.GetIgnoreChanges()
	}
	outs := args.Inputs.Copy()
	switch args.TypeToken {
	case "aws:secretsmanager/secret:Secret":
		name := args.Inputs["name"].StringValue()
		outs["arn"] = resource.NewStringProperty("arn:aws:secretsmanager:eu-west-1:123456789012:secret:" + name + "-AbCdEf")
	case "aws:ec2/instance:Instance":
		outs["publicIp"] = resource.NewStringProperty("203.0.113.10")
	case "aws:iam/role:Role", "aws:iam/instanceProfile:InstanceProfile":
		outs["name"] = args.Inputs["name"]
	}
	return args.Name + "_id", outs, nil
}

func (m *mocks) Call(args pulumi.MockCallArgs) (resource.PropertyMap, error) {
	if args.Token == "aws:ssm/getParameter:getParameter" {
		return resource.PropertyMap{"value": resource.NewStringProperty("ami-0123456789"), "name": args.Args["name"]}, nil
	}
	return nil, fmt.Errorf("unexpected call %s", args.Token)
}

func testPlan() Plan {
	return Plan{
		OrgID: "0190a1b2-0000-7000-8000-000000000001", DeploymentID: "0190a1b2-0000-7000-8000-000000000002",
		ConnectionID: "0190a1b2-0000-7000-8000-0000000000c1", ConnShort: "0000000000c1", Slug: "support-bot-staging-abcde",
		Region: "eu-west-1", InstanceType: "t4g.small", Arch: "arm64",
		BinaryURL:    "https://app.example.test/dl/0123abcd.1796290000.mac_-x/support-bot-linux-arm64",
		BinarySHA256: strings.Repeat("ab", 32), Hostname: "support-bot-staging-abcde.run.example.test",
		PlatformSecret: map[string]string{"OPENHARNESS_ENDPOINT_KEYS": "sha256:" + strings.Repeat("cd", 32), "OPENHARNESS_DEPLOYMENT_TOKEN": "ohd_x"},
		CustomerEnv:    []string{"DEEPSEEK_API_KEY"},
	}
}

func TestProgramResources(t *testing.T) {
	m := &mocks{resources: map[string]resource.PropertyMap{}}
	p := testPlan()
	err := pulumi.RunErr(program(p), pulumi.WithMocks(pulumiProject, "dep-test", m))
	if err != nil {
		t.Fatal(err)
	}
	get := func(key string) resource.PropertyMap {
		r, ok := m.resources[key]
		if !ok {
			var have []string
			for k := range m.resources {
				have = append(have, k)
			}
			t.Fatalf("no resource %s (have %v)", key, have)
		}
		return r
	}
	plain := func(v resource.PropertyValue) resource.PropertyValue {
		if v.IsSecret() {
			return v.SecretValue().Element
		}
		return v
	}

	// Every resource carries the connection tag the IAM role's conditions need.
	for k, r := range m.resources {
		if strings.Contains(k, "SecretVersion") || strings.Contains(k, "RolePolicy") {
			continue
		}
		tags := r["tags"]
		if !tags.IsObject() || tags.ObjectValue()["openharness:connection"].StringValue() != p.ConnectionID {
			t.Errorf("%s is missing the connection tag: %v", k, tags)
		}
	}

	// Secrets live under the connection's prefix; the platform one is a
	// Pulumi secret (encrypted in state); the customer's starts empty.
	if n := get("aws:secretsmanager/secret:Secret::platform")["name"].StringValue(); n != "openharness/0000000000c1/support-bot-staging-abcde/platform" {
		t.Fatalf("platform secret name = %s", n)
	}
	pv := get("aws:secretsmanager/secretVersion:SecretVersion::platform")["secretString"]
	if !pv.IsSecret() || !strings.Contains(plain(pv).StringValue(), "sha256:") {
		t.Fatalf("platform secret value not marked secret: %v", pv)
	}
	if v := plain(get("aws:secretsmanager/secretVersion:SecretVersion::env")["secretString"]).StringValue(); v != `{"DEEPSEEK_API_KEY":""}` {
		t.Fatalf("customer placeholder = %s", v)
	}

	// The instance role can read exactly those two secrets.
	var pol map[string]any
	json.Unmarshal([]byte(plain(get("aws:iam/rolePolicy:RolePolicy::read-secrets")["policy"]).StringValue()), &pol)
	stmt := pol["Statement"].([]any)[0].(map[string]any)
	if stmt["Action"] != "secretsmanager:GetSecretValue" || len(stmt["Resource"].([]any)) != 2 {
		t.Fatalf("instance policy = %v", pol)
	}
	if get("aws:iam/role:Role::instance")["path"].StringValue() != "/openharness/0000000000c1/" {
		t.Fatal("instance role outside the connection's IAM path")
	}

	// Only 80 and 443 in.
	var ports []float64
	for _, in := range get("aws:ec2/securityGroup:SecurityGroup::web")["ingress"].ArrayValue() {
		ports = append(ports, in.ObjectValue()["fromPort"].NumberValue())
	}
	if fmt.Sprint(ports) != "[443 80]" {
		t.Fatalf("ingress ports = %v", ports)
	}

	inst := get("aws:ec2/instance:Instance::agent")
	md := inst["metadataOptions"].ObjectValue()
	if md["httpTokens"].StringValue() != "required" || md["httpPutResponseHopLimit"].NumberValue() != 1 {
		t.Fatalf("IMDSv2 not enforced: %v", md)
	}
	if !inst["rootBlockDevice"].ObjectValue()["encrypted"].BoolValue() || inst["ami"].StringValue() != "ami-0123456789" || inst["instanceType"].StringValue() != "t4g.small" {
		t.Fatalf("instance = %v", inst)
	}
	ud := plain(inst["userData"]).StringValue()
	for _, want := range []string{p.BinarySHA256, p.BinaryURL, caddySHA512["arm64"], "HOST=" + p.Hostname,
		"--secrets aws-sm:arn:aws:secretsmanager:eu-west-1:123456789012:secret:openharness/0000000000c1/support-bot-staging-abcde/platform-AbCdEf,aws-sm:"} {
		if !strings.Contains(ud, want) {
			t.Errorf("user data is missing %q", want)
		}
	}
	if strings.Contains(ud, "ohd_x") || strings.Contains(ud, strings.Repeat("cd", 32)) {
		t.Fatal("secrets leaked into user data")
	}
}

// A key change must not touch the running instance. Its user data holds a
// download link that differs every time, and the newest system image changes
// every few weeks; either would replace the server, its IP and its data.
func TestKeySyncKeepsInstance(t *testing.T) {
	for _, keep := range []bool{true, false} {
		m := &mocks{resources: map[string]resource.PropertyMap{}, ignored: map[string][]string{}}
		p := testPlan()
		p.KeepInstance = keep
		if err := pulumi.RunErr(program(p), pulumi.WithMocks(pulumiProject, "dep-test", m)); err != nil {
			t.Fatal(err)
		}
		got := strings.Join(m.ignored["aws:ec2/instance:Instance::agent"], ",")
		if keep != (got == "ami,userData") {
			t.Errorf("keep=%t: instance ignores changes to %q", keep, got)
		}
	}
}

func TestUserDataValidation(t *testing.T) {
	p := testPlan()
	arn := "arn:aws:secretsmanager:eu-west-1:123456789012:secret:openharness/x/y/platform-AbCdEf"
	ud, err := userData(p, arn, arn)
	if err != nil {
		t.Fatal(err)
	}
	if bash, err := exec.LookPath("bash"); err == nil {
		cmd := exec.Command(bash, "-n")
		cmd.Stdin = strings.NewReader(ud)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("user data is not valid bash: %v %s", err, out)
		}
	}
	// Without a hostname the instance derives an sslip.io name itself.
	p2 := p
	p2.Hostname = ""
	ud2, _ := userData(p2, arn, arn)
	if !strings.Contains(ud2, `HOST="${IP//./-}.sslip.io"`) {
		t.Fatal("no sslip.io fallback")
	}
	for name, mutate := range map[string]func(*Plan){
		"shell in URL":      func(p *Plan) { p.BinaryURL = "https://x.test/dl/$(reboot)" },
		"http URL":          func(p *Plan) { p.BinaryURL = "http://x.test/dl/a" },
		"bad sha":           func(p *Plan) { p.BinarySHA256 = "zz" },
		"bad hostname":      func(p *Plan) { p.Hostname = "a;b.test" },
		"bad slug":          func(p *Plan) { p.Slug = "x'; rm -rf /" },
		"unknown arch":      func(p *Plan) { p.Arch = "riscv64" },
		"newline in region": func(p *Plan) { p.Region = "eu-west-1\nreboot" },
	} {
		q := testPlan()
		mutate(&q)
		if _, err := userData(q, arn, arn); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := userData(p, "arn:aws:secretsmanager:eu-west-1:123456789012:secret:x`id`", arn); err == nil {
		t.Error("backtick in ARN accepted")
	}
}

func TestDeploySpecAndEnv(t *testing.T) {
	raw := json.RawMessage(`{"name":"a","server":{"port":9000,"authMode":"none","modelId":"m"},
		"model":{"apiKeyEnv":"DEEPSEEK_API_KEY","fallbacks":[{"apiKeyEnv":"OPENAI_API_KEY"},{"apiKeyEnv":""}]},
		"tools":{"http":[{"headers":{"Authorization":"Bearer ${GITHUB_TOKEN}","X":"${OPENHARNESS_INTERNAL}"}}]}}`)
	out, err := deploySpec(raw)
	if err != nil {
		t.Fatal(err)
	}
	var s map[string]any
	json.Unmarshal(out, &s)
	srv := s["server"].(map[string]any)
	if srv["host"] != "127.0.0.1" || srv["port"] != 8080.0 || srv["authMode"] != "bearer" || srv["apiKeyEnv"] != "OPENHARNESS_ENDPOINT_KEYS" || srv["modelId"] != "m" {
		t.Fatalf("server = %v", srv)
	}
	if got := strings.Join(customerEnv(raw), ","); got != "DEEPSEEK_API_KEY,GITHUB_TOKEN,OPENAI_API_KEY" {
		t.Fatalf("customer env = %s", got)
	}
}
