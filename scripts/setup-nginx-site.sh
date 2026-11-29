#!/usr/bin/env bash
# Obtain a certificate and write the vhost for ONE instance, installing Nginx and certbot
# only if they are missing.
# Run on the host as root:
#   sudo scripts/setup-nginx-site.sh --config deploy/instances/new-shop.env
#
# required: INSTANCE_ID  PUBLIC_DOMAIN  CERT_EMAIL        optional: APP_DIR DEPLOY_PATH
# Flags:    --dry-run   print the vhost and exit (no root, no changes)
#           --no-cert   skip certbot (certificate already exists)
#
# Safe on a host that already serves other sites (Forge, hand-written vhosts): it adds one
# file for this instance, never edits nginx.conf or other sites, refuses a domain another
# vhost already serves, and puts the old state back if `nginx -t` rejects the change.
#
# Safe to re-run. Before the first deploy the vhost answers 503 on "/". Once the deploy
# has generated <DEPLOY_PATH>/deploy/nginx/<INSTANCE_ID>.conf, running this script again
# switches the vhost to include it, validates with `nginx -t`, and reloads.
set -Eeuo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$here/lib/instance-config.sh"

parse_common_args "$@"
DRY_RUN=0; NO_CERT=0
for a in "${REST_ARGS[@]}"; do
  case "$a" in --dry-run) DRY_RUN=1 ;; --no-cert) NO_CERT=1 ;; *) die "Unknown argument: $a" ;; esac
done

require_vars INSTANCE_ID PUBLIC_DOMAIN
derive_defaults
validate_instance_settings

snippet="$DEPLOY_PATH/deploy/nginx/$INSTANCE_ID.conf"
live_dir="/etc/letsencrypt/live/$PUBLIC_DOMAIN"
site=""   # chosen once Nginx is known (sites-available layout or conf.d)

# True when this nginx understands "http2 on;" (1.25.1+). Unknown or not yet installed
# (e.g. --dry-run) counts as modern; only a detected older version takes the legacy form.
nginx_has_http2_directive() {
  local v
  v="$(nginx -v 2>&1 | sed -n 's|.*nginx/\([0-9][0-9.]*\).*|\1|p')"
  [[ -n "$v" ]] || return 0
  [[ "$(printf '%s\n1.25.1\n' "$v" | sort -V | head -n1)" == "1.25.1" ]]
}

render_vhost() {
  if [[ -f "$snippet" ]]; then
    app_block="    include $snippet;"
  else
    app_block="    # Not deployed yet: re-run this script after the first deploy to enable the app.
    location / { return 503; }"
  fi
  # nginx before 1.25.1 (Ubuntu 20.04 ships 1.18) has no standalone "http2" directive.
  local listen_443
  if nginx_has_http2_directive; then
    listen_443="    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;"
  else
    listen_443="    listen 443 ssl http2;
    listen [::]:443 ssl http2;"
  fi
  cat <<VHOST
# Managed by scripts/setup-nginx-site.sh for instance "$INSTANCE_ID". Re-run the script to change.
server {
    listen 80;
    listen [::]:80;
    server_name $PUBLIC_DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://\$host\$request_uri; }
}
server {
$listen_443
    server_name $PUBLIC_DOMAIN;
    ssl_certificate     $live_dir/fullchain.pem;
    ssl_certificate_key $live_dir/privkey.pem;
$app_block
}
VHOST
}

if ((DRY_RUN)); then render_vhost; exit 0; fi
[[ "${EUID}" -eq 0 ]] || die "Run as root (sudo $0 ...)."
require_vars CERT_EMAIL

# Install only what is missing. `apt install nginx` on a host with Nginx from nginx.org
# (or any other build) could replace the running server.
if ! command -v nginx >/dev/null; then
  info "Installing nginx"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y nginx
fi
if ! command -v certbot >/dev/null; then
  info "Installing certbot"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y certbot
fi
systemctl is-active --quiet nginx || systemctl enable --now nginx

# Where this Nginx reads sites from: the Debian layout includes sites-enabled, others
# (nginx.org packages) only conf.d.
nginx_dump="$(nginx -T 2>/dev/null || true)"
if grep -qE 'include[[:space:]]+/etc/nginx/sites-enabled/' <<<"$nginx_dump"; then
  site="/etc/nginx/sites-available/$INSTANCE_ID"; link="/etc/nginx/sites-enabled/$INSTANCE_ID"
else
  site="/etc/nginx/conf.d/$INSTANCE_ID.conf"; link=""
fi
info "Using $site"

# Refuse a domain that some other vhost already answers for.
clash="$(awk -v d="$PUBLIC_DOMAIN" -v me="$site" '
  /^# configuration file / { f = $4; sub(/:$/, "", f); next }
  $1 == "server_name" && f != me && f !~ ("/" "'"$INSTANCE_ID"'" "(\\.conf)?$") {
    for (i = 2; i <= NF; i++) { n = $i; sub(/;$/, "", n); if (n == d) { print f; exit } }
  }' <<<"$nginx_dump")"
[[ -z "$clash" ]] || die "$PUBLIC_DOMAIN is already served by $clash. Remove it from there first."

# Put the previous state back if Nginx rejects what we wrote, so a mistake here can never
# stay in place and break the next reload of every other site on the host.
backup=""
if [[ -f "$site" ]]; then backup="$(mktemp)"; cp -p "$site" "$backup"; fi
restore_site() {
  if [[ -n "$backup" ]]; then cp -p "$backup" "$site"
  else rm -f "$site" ${link:+"$link"}; fi
}
apply_site() { # reads the vhost from stdin
  cat > "$site"
  [[ -z "$link" ]] || ln -sf "$site" "$link"
  if ! nginx -t; then
    restore_site
    die "Nginx rejected the new vhost; the previous configuration was put back and nothing was reloaded."
  fi
  systemctl reload nginx
}

# The cert needs port 80 reachable and DNS pointing here. Fail early with a clear message.
if ((NO_CERT == 0)) && [[ ! -d "$live_dir" ]]; then
  resolved="$(getent hosts "$PUBLIC_DOMAIN" | awk '{print $1; exit}' || true)"
  [[ -n "$resolved" ]] || die "$PUBLIC_DOMAIN does not resolve yet. Create the DNS record first (Cloudflare: DNS-only until the cert is issued)."
  info "$PUBLIC_DOMAIN resolves to $resolved (confirm this host's public IP matches)."
  install -d /var/www/html
  # Answer the challenge from a vhost of our own. On a host that already serves other sites,
  # an existing default_server would otherwise catch the request (and e.g. redirect it away).
  apply_site <<ACME
# Temporary: replaced with the full vhost once the certificate exists.
server {
    listen 80;
    listen [::]:80;
    server_name $PUBLIC_DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 503; }
}
ACME
  certbot certonly --webroot -w /var/www/html -d "$PUBLIC_DOMAIN" \
    --non-interactive --agree-tos -m "$CERT_EMAIL"
fi
[[ -d "$live_dir" ]] || die "No certificate at $live_dir. Issue one, or fix DNS and re-run."

render_vhost | apply_site

if [[ -f "$snippet" ]]; then
  info "Done. $PUBLIC_DOMAIN now proxies to 127.0.0.1:$EDGE_HTTP_PORT via $snippet"
else
  info "Done. $PUBLIC_DOMAIN answers 503 until the first deploy; then re-run this script."
fi
