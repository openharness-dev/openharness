package main

// The CloudFormation template a customer runs in their AWS account to
// connect it. It creates (optionally) the IAM OIDC provider for our issuer
// and one role that only our tokens for this exact connection can assume.
// The role can manage only what OpenHarness deploys: instances and security
// groups tagged with this connection, secrets under openharness/, and
// instance roles under the /openharness/ path.

import (
	"strings"
)

const cfnTemplate = `AWSTemplateFormatVersion: "2010-09-09"
Description: >-
  OpenHarness connection "{{NAME}}". Lets OpenHarness deploy agents into this
  account with 5-minute tokens from {{ISSUER}}; no long-lived keys are shared.
  Delete this stack to disconnect.

Parameters:
  CreateOIDCProvider:
    Type: String
    AllowedValues: ["true", "false"]
    Default: "true"
    Description: >-
      Set to false if this account already has an IAM OIDC provider for
      {{ISSUER_HOST}} (for example from another OpenHarness connection).

Conditions:
  CreateProvider: !Equals [!Ref CreateOIDCProvider, "true"]

Resources:
  OpenHarnessOIDCProvider:
    Type: AWS::IAM::OIDCProvider
    Condition: CreateProvider
    Properties:
      Url: {{ISSUER}}
      ClientIdList: [sts.amazonaws.com]

  DeployerRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: OpenHarnessDeployer-{{SHORT}}
      Description: OpenHarness connection {{CONNECTION}} ({{NAME}})
      MaxSessionDuration: 3600
      AssumeRolePolicyDocument:
        Version: "2012-10-17"
        Statement:
          - Effect: Allow
            Principal:
              Federated: !Sub "arn:${AWS::Partition}:iam::${AWS::AccountId}:oidc-provider/{{ISSUER_HOST}}"
            Action: sts:AssumeRoleWithWebIdentity
            Condition:
              StringEquals:
                "{{ISSUER_HOST}}:aud": sts.amazonaws.com
                "{{ISSUER_HOST}}:sub": "{{SUBJECT}}"
      Tags:
        - Key: openharness:connection
          Value: "{{CONNECTION}}"
      Policies:
        - PolicyName: openharness-deploy
          PolicyDocument:
            Version: "2012-10-17"
            Statement:
              - Sid: ReadOnly
                Effect: Allow
                Action:
                  - ec2:Describe*
                  - ssm:GetParameter
                  - ssm:GetParameters
                Resource: "*"
              - Sid: LaunchTaggedInstances
                Effect: Allow
                Action: [ec2:RunInstances, ec2:CreateSecurityGroup]
                Resource:
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:instance/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:volume/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:security-group/*"
                Condition:
                  StringEquals:
                    "aws:RequestTag/openharness:connection": "{{CONNECTION}}"
              # The network interface RunInstances creates for the instance
              # carries no request tags (the instance and its volume do), so
              # it cannot sit under the tag condition above. The instance
              # itself still must be tagged.
              - Sid: LaunchFromSharedResources
                Effect: Allow
                Action: [ec2:RunInstances, ec2:CreateSecurityGroup]
                Resource:
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:network-interface/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*::image/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:subnet/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:vpc/*"
                  - !Sub "arn:${AWS::Partition}:ec2:*:${AWS::AccountId}:security-group/*"
              - Sid: TagOnCreate
                Effect: Allow
                Action: ec2:CreateTags
                Resource: "*"
                Condition:
                  StringEquals:
                    "ec2:CreateAction": [RunInstances, CreateSecurityGroup]
              - Sid: ManageOwnResources
                Effect: Allow
                Action:
                  - ec2:TerminateInstances
                  - ec2:StopInstances
                  - ec2:StartInstances
                  - ec2:RebootInstances
                  - ec2:ModifyInstanceAttribute
                  - ec2:ModifyInstanceMetadataOptions
                  - ec2:CreateTags
                  - ec2:DeleteTags
                  - ec2:DeleteSecurityGroup
                  - ec2:AuthorizeSecurityGroupIngress
                  - ec2:RevokeSecurityGroupIngress
                  - ec2:AuthorizeSecurityGroupEgress
                  - ec2:RevokeSecurityGroupEgress
                Resource: "*"
                Condition:
                  StringEquals:
                    "aws:ResourceTag/openharness:connection": "{{CONNECTION}}"
              - Sid: DeploymentSecrets
                Effect: Allow
                Action:
                  - secretsmanager:CreateSecret
                  - secretsmanager:PutSecretValue
                  - secretsmanager:DescribeSecret
                  - secretsmanager:DeleteSecret
                  - secretsmanager:UpdateSecret
                  - secretsmanager:GetSecretValue
                  - secretsmanager:GetResourcePolicy
                  - secretsmanager:ListSecretVersionIds
                  - secretsmanager:TagResource
                  - secretsmanager:UntagResource
                Resource: !Sub "arn:${AWS::Partition}:secretsmanager:*:${AWS::AccountId}:secret:openharness/{{SHORT}}/*"
              - Sid: InstanceRoles
                Effect: Allow
                Action:
                  - iam:CreateRole
                  - iam:DeleteRole
                  - iam:GetRole
                  - iam:TagRole
                  - iam:UntagRole
                  - iam:PutRolePolicy
                  - iam:GetRolePolicy
                  - iam:DeleteRolePolicy
                  - iam:ListRolePolicies
                  - iam:ListAttachedRolePolicies
                  - iam:ListInstanceProfilesForRole
                  - iam:TagInstanceProfile
                  - iam:UntagInstanceProfile
                  - iam:CreateInstanceProfile
                  - iam:DeleteInstanceProfile
                  - iam:GetInstanceProfile
                  - iam:AddRoleToInstanceProfile
                  - iam:RemoveRoleFromInstanceProfile
                Resource:
                  - !Sub "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/openharness/{{SHORT}}/*"
                  - !Sub "arn:${AWS::Partition}:iam::${AWS::AccountId}:instance-profile/openharness/{{SHORT}}/*"
              - Sid: PassInstanceRolesToEC2Only
                Effect: Allow
                Action: iam:PassRole
                Resource: !Sub "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/openharness/{{SHORT}}/*"
                Condition:
                  StringEquals:
                    "iam:PassedToService": ec2.amazonaws.com

Outputs:
  RoleArn:
    Description: Paste this into OpenHarness to finish connecting.
    Value: !GetAtt DeployerRole.Arn
`

// connectionShort is a stable 12-character id fragment used in AWS names.
func connectionShort(id string) string {
	s := strings.ReplaceAll(id, "-", "")
	if len(s) > 12 {
		s = s[len(s)-12:]
	}
	return s
}

func connectionSubject(orgID, connectionID string) string {
	return "org:" + orgID + ":connection:" + connectionID
}

// yamlQuoted makes a user-chosen name safe inside a double-quoted YAML
// scalar and a folded description.
func yamlSafe(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '"' || r == '\\' || r == '\n' || r == '\r' || r == '#' || r == ':' {
			return ' '
		}
		return r
	}, s)
}

func renderCFN(o *OIDCIssuer, orgID string, c Connection) string {
	return strings.NewReplacer(
		"{{NAME}}", yamlSafe(c.Name),
		"{{ISSUER}}", o.Issuer(),
		"{{ISSUER_HOST}}", o.IssuerHost(),
		"{{SUBJECT}}", connectionSubject(orgID, c.ID),
		"{{CONNECTION}}", c.ID,
		"{{SHORT}}", connectionShort(c.ID),
	).Replace(cfnTemplate)
}
