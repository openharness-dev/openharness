package main

// The instance's first-boot script (cloud-init user data, Amazon Linux 2023).
// It installs two programs, each checked against a pinned hash before use:
//   - the agent binary, built and signed by OpenHarness (SHA-256 from the build);
//   - Caddy, which gets a Let's Encrypt certificate and proxies HTTPS to the
//     agent on 127.0.0.1:8080 (SHA-512 from Caddy's release checksums).
// Both run as unprivileged systemd services with no secrets on disk: the
// agent reads its two Secrets Manager secrets with the instance role.

import (
	"bytes"
	"fmt"
	"regexp"
	"strings"
	"text/template"
)

const caddyVersion = "2.11.9"

// From caddy_2.11.9_checksums.txt on the GitHub release.
var caddySHA512 = map[string]string{
	"amd64": "0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75",
	"arm64": "9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0",
}

var userDataTmpl = template.Must(template.New("ud").Parse(`#!/bin/bash
# OpenHarness deployment {{.Slug}}: installed on first boot.
set -euo pipefail
exec > >(tee -a /var/log/openharness-setup.log) 2>&1

useradd --system --home-dir /var/lib/openharness --create-home --shell /sbin/nologin openharness || true
useradd --system --home-dir /var/lib/caddy --create-home --shell /sbin/nologin caddy || true

# The agent, checked against the SHA-256 of the build OpenHarness made.
curl -fsSL --retry 5 --retry-delay 3 -o /tmp/agent {{.BinaryURL}}
echo "{{.BinarySHA256}}  /tmp/agent" | sha256sum -c -
install -m 0755 /tmp/agent /usr/local/bin/openharness-agent
rm -f /tmp/agent

# Caddy {{.CaddyVersion}}, checked against its published SHA-512.
curl -fsSL --retry 5 --retry-delay 3 -o /tmp/caddy.tgz https://github.com/caddyserver/caddy/releases/download/v{{.CaddyVersion}}/caddy_{{.CaddyVersion}}_linux_{{.Arch}}.tar.gz
echo "{{.CaddySHA512}}  /tmp/caddy.tgz" | sha512sum -c -
tar -xzf /tmp/caddy.tgz -C /usr/local/bin caddy
rm -f /tmp/caddy.tgz

{{if .Hostname}}HOST={{.Hostname}}
{{else}}TOKEN=$(curl -fsS -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http://169.254.169.254/latest/api/token)
IP=$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)
HOST="${IP//./-}.sslip.io"
{{end}}
mkdir -p /etc/caddy
cat > /etc/caddy/Caddyfile <<EOF
$HOST {
	reverse_proxy 127.0.0.1:8080
	header -Server
}
EOF

cat > /etc/systemd/system/openharness-agent.service <<'EOF'
[Unit]
Description=OpenHarness agent ({{.Slug}})
After=network-online.target
Wants=network-online.target

[Service]
User=openharness
WorkingDirectory=/var/lib/openharness
Environment=AWS_REGION={{.Region}}
Environment=OPENHARNESS_DRAIN_SECONDS=5
ExecStart=/usr/local/bin/openharness-agent --host 127.0.0.1 --port 8080 --secrets aws-sm:{{.PlatformSecretARN}},aws-sm:{{.CustomerSecretARN}}
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/openharness

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/caddy.service <<'EOF'
[Unit]
Description=Caddy (HTTPS for the OpenHarness agent)
After=network-online.target
Wants=network-online.target

[Service]
User=caddy
Environment=XDG_DATA_HOME=/var/lib/caddy XDG_CONFIG_HOME=/var/lib/caddy
ExecStart=/usr/local/bin/caddy run --config /etc/caddy/Caddyfile
Restart=always
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/caddy

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now openharness-agent.service caddy.service
`))

var (
	shellSafeURL = regexp.MustCompile(`^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9._~/%+=-]*$`)
	hexRe        = regexp.MustCompile(`^[0-9a-f]{64}$`)
	hostRe       = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`)
	arnRe        = regexp.MustCompile(`^arn:aws[a-z-]*:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]+$`)
	slugRe       = regexp.MustCompile(`^[a-z0-9-]{1,48}$`)
)

// userData renders the script. Every interpolated value is validated against
// a strict pattern first, so nothing from a spec or a user can inject shell.
func userData(p Plan, platformARN, customerARN string) (string, error) {
	switch {
	case !shellSafeURL.MatchString(p.BinaryURL):
		return "", fmt.Errorf("binary URL not allowed: %q", p.BinaryURL)
	case !hexRe.MatchString(p.BinarySHA256):
		return "", fmt.Errorf("bad binary SHA-256")
	case p.Hostname != "" && !hostRe.MatchString(p.Hostname):
		return "", fmt.Errorf("bad hostname %q", p.Hostname)
	case !arnRe.MatchString(platformARN) || !arnRe.MatchString(customerARN):
		return "", fmt.Errorf("bad secret ARN")
	case !slugRe.MatchString(p.Slug) || !slugRe.MatchString(p.Region):
		return "", fmt.Errorf("bad slug or region")
	case caddySHA512[p.Arch] == "":
		return "", fmt.Errorf("unsupported architecture %q", p.Arch)
	}
	var b bytes.Buffer
	err := userDataTmpl.Execute(&b, map[string]string{
		"Slug": p.Slug, "Region": p.Region, "Arch": p.Arch, "Hostname": p.Hostname,
		"BinaryURL": p.BinaryURL, "BinarySHA256": p.BinarySHA256,
		"CaddyVersion": caddyVersion, "CaddySHA512": caddySHA512[p.Arch],
		"PlatformSecretARN": platformARN, "CustomerSecretARN": customerARN,
	})
	if b.Len() > 16000 {
		return "", fmt.Errorf("user data too large")
	}
	return strings.TrimLeft(b.String(), "\n"), err
}
