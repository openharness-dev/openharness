package main

// The Pulumi program for one deployment: everything it creates in the
// customer's AWS account. Starter tier: one instance in the default VPC.
//
//   secret   openharness/<conn>/<slug>/platform   endpoint key hashes, heartbeat URL and token (we manage it)
//   secret   openharness/<conn>/<slug>/env        the customer's model keys (created empty; never overwritten)
//   role     /openharness/<conn>/oh-<slug>        lets the instance read those two secrets, nothing else
//   sg       oh-<slug>                            80 and 443 in (TLS via Caddy), all out
//   instance Amazon Linux 2023, IMDSv2 only, encrypted root volume, user data from userdata.go
//
// Every resource is tagged openharness:connection/deployment/org; the
// connection's IAM role only allows acting on resources with its tag.

import (
	"encoding/json"
	"fmt"

	"github.com/pulumi/pulumi-aws/sdk/v7/go/aws/ec2"
	"github.com/pulumi/pulumi-aws/sdk/v7/go/aws/iam"
	"github.com/pulumi/pulumi-aws/sdk/v7/go/aws/secretsmanager"
	"github.com/pulumi/pulumi-aws/sdk/v7/go/aws/ssm"
	"github.com/pulumi/pulumi/sdk/v3/go/pulumi"
)

// Plan is everything the program needs; it holds no AWS credentials (those
// come from the environment of the Pulumi process, see provision.go).
type Plan struct {
	OrgID, DeploymentID, ConnectionID string
	ConnShort, Slug                   string
	Region, InstanceType, Arch        string // arch: amd64 | arm64
	BinaryURL, BinarySHA256           string
	Hostname                          string // empty: <public-ip>.sslip.io, decided on the instance
	PlatformSecret                    map[string]string
	CustomerEnv                       []string // env var names the customer fills in
	KeepInstance                      bool     // only the secret changes; never replace the server
}

// Outputs are what the worker records after an update.
type Outputs struct {
	InstanceID         string   `json:"instanceId"`
	PublicIP           string   `json:"publicIp"`
	PlatformSecretARN  string   `json:"platformSecretArn"`
	CustomerSecretARN  string   `json:"customerSecretArn"`
	CustomerSecretName string   `json:"customerSecretName"`
	CustomerEnv        []string `json:"customerEnv"` // what the customer must fill in
}

func (p Plan) tags() pulumi.StringMap {
	return pulumi.StringMap{
		"openharness:connection": pulumi.String(p.ConnectionID),
		"openharness:deployment": pulumi.String(p.DeploymentID),
		"openharness:org":        pulumi.String(p.OrgID),
		"Name":                   pulumi.String("openharness-" + p.Slug),
	}
}

func (p Plan) secretPrefix() string { return "openharness/" + p.ConnShort + "/" + p.Slug }

func amiParameter(arch string) string {
	if arch == "arm64" {
		return "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
	}
	return "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

// program returns the Pulumi program for a plan.
func program(p Plan) pulumi.RunFunc {
	return func(ctx *pulumi.Context) error {
		tags := p.tags()

		platformJSON, err := json.Marshal(p.PlatformSecret)
		if err != nil {
			return err
		}
		platform, err := secretsmanager.NewSecret(ctx, "platform", &secretsmanager.SecretArgs{
			Name:                 pulumi.String(p.secretPrefix() + "/platform"),
			Description:          pulumi.String("Managed by OpenHarness: endpoint key hashes and the heartbeat token. Do not edit."),
			RecoveryWindowInDays: pulumi.Int(0), // a re-deploy can reuse the name at once
			Tags:                 tags,
		})
		if err != nil {
			return err
		}
		if _, err := secretsmanager.NewSecretVersion(ctx, "platform", &secretsmanager.SecretVersionArgs{
			SecretId:     platform.ID(),
			SecretString: pulumi.ToSecret(pulumi.String(string(platformJSON))).(pulumi.StringOutput),
		}); err != nil {
			return err
		}

		placeholder := map[string]string{}
		for _, name := range p.CustomerEnv {
			placeholder[name] = ""
		}
		placeholderJSON, _ := json.Marshal(placeholder)
		customer, err := secretsmanager.NewSecret(ctx, "env", &secretsmanager.SecretArgs{
			Name:                 pulumi.String(p.secretPrefix() + "/env"),
			Description:          pulumi.String("Your agent's secrets (model API keys). OpenHarness created it empty and never reads or writes it."),
			RecoveryWindowInDays: pulumi.Int(0),
			Tags:                 tags,
		})
		if err != nil {
			return err
		}
		// Only the first version is ours; afterwards the customer owns the value.
		if _, err := secretsmanager.NewSecretVersion(ctx, "env", &secretsmanager.SecretVersionArgs{
			SecretId:     customer.ID(),
			SecretString: pulumi.String(string(placeholderJSON)),
		}, pulumi.IgnoreChanges([]string{"secretString"})); err != nil {
			return err
		}

		role, err := iam.NewRole(ctx, "instance", &iam.RoleArgs{
			Name: pulumi.String("oh-" + p.Slug),
			Path: pulumi.String("/openharness/" + p.ConnShort + "/"),
			AssumeRolePolicy: pulumi.String(`{"Version":"2012-10-17","Statement":[{"Effect":"Allow",` +
				`"Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}`),
			Tags: tags,
		})
		if err != nil {
			return err
		}
		if _, err := iam.NewRolePolicy(ctx, "read-secrets", &iam.RolePolicyArgs{
			Role: role.Name,
			Policy: pulumi.All(platform.Arn, customer.Arn).ApplyT(func(arns []any) (string, error) {
				b, err := json.Marshal(map[string]any{
					"Version": "2012-10-17",
					"Statement": []any{map[string]any{
						"Effect": "Allow", "Action": "secretsmanager:GetSecretValue", "Resource": arns,
					}},
				})
				return string(b), err
			}).(pulumi.StringOutput),
		}); err != nil {
			return err
		}
		profile, err := iam.NewInstanceProfile(ctx, "instance", &iam.InstanceProfileArgs{
			Name: pulumi.String("oh-" + p.Slug),
			Path: pulumi.String("/openharness/" + p.ConnShort + "/"),
			Role: role.Name,
			Tags: tags,
		})
		if err != nil {
			return err
		}

		sg, err := ec2.NewSecurityGroup(ctx, "web", &ec2.SecurityGroupArgs{
			Name:        pulumi.String("oh-" + p.Slug),
			Description: pulumi.String("OpenHarness agent: HTTPS in (and HTTP for certificate issuance)"),
			Ingress: ec2.SecurityGroupIngressArray{
				&ec2.SecurityGroupIngressArgs{Protocol: pulumi.String("tcp"), FromPort: pulumi.Int(443), ToPort: pulumi.Int(443),
					CidrBlocks: pulumi.StringArray{pulumi.String("0.0.0.0/0")}, Ipv6CidrBlocks: pulumi.StringArray{pulumi.String("::/0")}},
				&ec2.SecurityGroupIngressArgs{Protocol: pulumi.String("tcp"), FromPort: pulumi.Int(80), ToPort: pulumi.Int(80),
					CidrBlocks: pulumi.StringArray{pulumi.String("0.0.0.0/0")}, Ipv6CidrBlocks: pulumi.StringArray{pulumi.String("::/0")}},
			},
			Egress: ec2.SecurityGroupEgressArray{
				&ec2.SecurityGroupEgressArgs{Protocol: pulumi.String("-1"), FromPort: pulumi.Int(0), ToPort: pulumi.Int(0),
					CidrBlocks: pulumi.StringArray{pulumi.String("0.0.0.0/0")}, Ipv6CidrBlocks: pulumi.StringArray{pulumi.String("::/0")}},
			},
			Tags: tags,
		})
		if err != nil {
			return err
		}

		ami, err := ssm.LookupParameter(ctx, &ssm.LookupParameterArgs{Name: amiParameter(p.Arch)})
		if err != nil {
			return fmt.Errorf("look up the Amazon Linux image: %w", err)
		}
		userData := pulumi.All(platform.Arn, customer.Arn).ApplyT(func(arns []any) (string, error) {
			return userData(p, arns[0].(string), arns[1].(string))
		}).(pulumi.StringOutput)

		var opts []pulumi.ResourceOption
		if p.KeepInstance {
			opts = append(opts, pulumi.IgnoreChanges([]string{"ami", "userData"}))
		}
		inst, err := ec2.NewInstance(ctx, "agent", &ec2.InstanceArgs{
			Ami:                     pulumi.String(ami.Value),
			InstanceType:            pulumi.String(p.InstanceType),
			IamInstanceProfile:      profile.Name,
			VpcSecurityGroupIds:     pulumi.StringArray{sg.ID()},
			UserData:                userData,
			UserDataReplaceOnChange: pulumi.Bool(true),
			MetadataOptions: &ec2.InstanceMetadataOptionsArgs{
				HttpTokens:              pulumi.String("required"), // IMDSv2 only
				HttpPutResponseHopLimit: pulumi.Int(1),
				HttpEndpoint:            pulumi.String("enabled"),
			},
			RootBlockDevice: &ec2.InstanceRootBlockDeviceArgs{
				VolumeSize: pulumi.Int(20), VolumeType: pulumi.String("gp3"), Encrypted: pulumi.Bool(true),
				Tags: tags,
			},
			Tags:         tags,
			Monitoring:   pulumi.Bool(false),
			EbsOptimized: pulumi.Bool(true),
		}, opts...)
		if err != nil {
			return err
		}

		ctx.Export("instanceId", inst.ID())
		ctx.Export("publicIp", inst.PublicIp)
		ctx.Export("platformSecretArn", platform.Arn)
		ctx.Export("customerSecretArn", customer.Arn)
		ctx.Export("customerSecretName", customer.Name)
		return nil
	}
}
