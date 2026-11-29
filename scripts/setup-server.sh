#!/usr/bin/env bash
# Bootstrap a clean Ubuntu 20.04/22.04/24.04/26.04 host for Compose deployment.
# Run as root. Settings (all optional, pass as environment variables):
#   APP_USER             deploy account to create            (default: deploy)
#   APP_DIR              root directory for installations    (default: /opt/qsell)
#   SSH_PUBLIC_KEY       public key line to authorise for APP_USER
#   SSH_PUBLIC_KEY_FILE  file containing that public key line
#   SSH_PORT             extra SSH port to keep open in the firewall. Every port sshd
#                        listens on is always kept open (default 22 if sshd is unknown)
#   ENABLE_FIREWALL      auto | yes | no                      (default: auto)
#                        auto: add rules to a firewall that is already on; switch it on
#                        only when nothing else on this host listens publicly.
# Safe on a host that already runs other applications: an existing Docker, its daemon
# settings, an active firewall, Nginx and Forge-managed sites are left as they are.
# The account has a locked password, so ssh-copy-id cannot work: pass the key here,
# or append it to ~APP_USER/.ssh/authorized_keys yourself.
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script as root (sudo $0)." >&2
  exit 1
fi

APP_USER="${APP_USER:-deploy}"
APP_DIR="${APP_DIR:-/opt/qsell}"
if [[ ! "${APP_USER}" =~ ^[a-z_][a-z0-9_-]{0,30}$ || ! "${APP_DIR}" =~ ^/[A-Za-z0-9/_-]+$ ]]; then
  echo "Invalid APP_USER or APP_DIR." >&2
  exit 1
fi
source /etc/os-release

if [[ "${ID:-}" != "ubuntu" ]]; then
  echo "This bootstrap currently supports Ubuntu only." >&2
  exit 1
fi
case "${VERSION_ID:-}" in
  20.04|22.04|24.04|26.04) ;;
  *)
    echo "Unsupported Ubuntu release: ${VERSION_ID:-unknown} (expected 20.04, 22.04, 24.04, or 26.04)." >&2
    exit 1
    ;;
esac

apt-get update
apt-get install -y ca-certificates curl ufw

# A host that already runs Docker and Compose keeps its engine: installing packages over a
# running daemon can restart other people's containers.
if docker version >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  echo "Docker and Compose are already installed; leaving the engine and its settings unchanged."
else
  # Install current Docker Engine, Compose v2, and Buildx from Docker's apt repo.
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io \
    docker-buildx-plugin docker-compose-plugin

  # Never replace a daemon.json someone already wrote.
  if [[ ! -s /etc/docker/daemon.json ]]; then
    cat > /etc/docker/daemon.json <<'EOF'
{
  "log-driver": "local",
  "log-opts": {
    "max-size": "20m",
    "max-file": "5"
  },
  "live-restore": true
}
EOF
    systemctl restart docker
  else
    echo "Kept the existing /etc/docker/daemon.json (log rotation is not configured by this script)."
  fi
  systemctl enable --now docker
fi

if ! id "${APP_USER}" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "${APP_USER}"
  passwd --lock "${APP_USER}"
fi
usermod -aG docker "${APP_USER}"

# Docker socket access is root-equivalent. Use this account only for deploys;
# do not set a password or grant passwordless sudo here.
install -d -o "${APP_USER}" -g "${APP_USER}" -m 0750 "${APP_DIR}"
install -d -o "${APP_USER}" -g "${APP_USER}" -m 0750 "${APP_DIR}/instances"
install -d -o "${APP_USER}" -g "${APP_USER}" -m 0700 "${APP_DIR}/secrets"

# Authorise the deployment key (never needs a password on the account).
PUBKEY="${SSH_PUBLIC_KEY:-}"
if [[ -z "${PUBKEY}" && -n "${SSH_PUBLIC_KEY_FILE:-}" ]]; then PUBKEY="$(head -n 1 "${SSH_PUBLIC_KEY_FILE}")"; fi
if [[ -n "${PUBKEY}" ]]; then
  [[ "${PUBKEY}" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+)\  ]] || { echo "SSH public key is not a valid single key line." >&2; exit 1; }
  home="$(getent passwd "${APP_USER}" | cut -d: -f6)"
  install -d -o "${APP_USER}" -g "${APP_USER}" -m 0700 "${home}/.ssh"
  touch "${home}/.ssh/authorized_keys"
  grep -qxF "${PUBKEY}" "${home}/.ssh/authorized_keys" || printf '%s\n' "${PUBKEY}" >> "${home}/.ssh/authorized_keys"
  chown "${APP_USER}:${APP_USER}" "${home}/.ssh/authorized_keys"
  chmod 600 "${home}/.ssh/authorized_keys"
  echo "Authorised the supplied SSH key for ${APP_USER}."
fi

# Firewall. Every port sshd listens on stays open, or switching the firewall on would cut
# this session off. A firewall that is already on is only added to, never reset.
ssh_ports="$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }' | sort -un | tr '\n' ' ')"
ssh_ports="${ssh_ports:-22} ${SSH_PORT:-}"
for port in ${ssh_ports}; do
  if [[ ! "${port}" =~ ^[0-9]{1,5}$ ]] || (( port < 1 || port > 65535 )); then
    echo "Invalid SSH port: ${port}" >&2
    exit 1
  fi
done
if [[ -n "${SSH_PORT:-}" ]] && ! sshd -T 2>/dev/null | awk '$1 == "port" { print $2 }' | grep -qx "${SSH_PORT}"; then
  echo "Warning: sshd is not listening on SSH_PORT=${SSH_PORT}. Is this the right host?" >&2
fi

firewall_was_on=0
ufw status | grep -q '^Status: active' && firewall_was_on=1

# Public listeners other than SSH, 80 and 443 (loopback excluded): services that a new
# firewall would cut off.
other_listeners="$(ss -H -ltn 2>/dev/null | awk '{ print $4 }' \
  | grep -vE '^(127\.|\[::1\]|localhost)' | sed -E 's/.*:([0-9]+)$/\1/' | sort -un \
  | grep -vxE "80|443$(for p in ${ssh_ports}; do printf '|%s' "$p"; done)" || true)"

ENABLE_FIREWALL="${ENABLE_FIREWALL:-auto}"
enable_now=0
case "${ENABLE_FIREWALL}" in
  yes) enable_now=1 ;;
  no) enable_now=0 ;;
  auto) if [[ -z "${other_listeners}" ]]; then enable_now=1; fi ;;
  *) echo "ENABLE_FIREWALL must be auto, yes or no." >&2; exit 1 ;;
esac

if (( firewall_was_on == 0 && enable_now == 0 )); then
  echo "Firewall left off: other services listen on port(s): $(echo ${other_listeners} | tr '\n' ' ')"
  echo "Open what they need, then run: ENABLE_FIREWALL=yes ./scripts/setup-server.sh"
else
  for port in ${ssh_ports}; do ufw allow "${port}/tcp"; done
  ufw allow 80/tcp
  ufw allow 443/tcp
  if (( firewall_was_on == 0 )); then ufw --force enable; fi
  echo "Firewall: SSH (${ssh_ports}), 80 and 443 allowed; existing rules untouched."
fi

echo "Docker Engine and Compose are ready. Deployment root: ${APP_DIR}"
echo "Next: run scripts/provision-instance.sh as ${APP_USER} for each installation."
echo "If you did not pass SSH_PUBLIC_KEY, add the deploy key to ~${APP_USER}/.ssh/authorized_keys."
