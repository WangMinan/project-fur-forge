#!/usr/bin/env bash
set -uo pipefail

public_host=""
admin_host=""
reload_requested=0
require_tls=1
failures=0

usage() {
  echo "usage: $0 --public-host HOST --admin-host HOST [--reload] [--http-only]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --public-host)
      public_host="${2:-}"
      shift 2
      ;;
    --admin-host)
      admin_host="${2:-}"
      shift 2
      ;;
    --http-only)
      require_tls=0
      shift
      ;;
    --reload)
      reload_requested=1
      shift
      ;;
    *)
      usage
      exit 2
      ;;
  esac
done

valid_host() {
  [[ "$1" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] \
    && [[ "$1" == *.* ]] \
    && [[ "$1" != *".."* ]]
}

if ! valid_host "$public_host" || ! valid_host "$admin_host" || [[ "$public_host" == "$admin_host" ]]; then
  usage
  exit 2
fi

pass() {
  printf 'PASS\t%s\n' "$1"
}

fail() {
  printf 'FAIL\t%s\n' "$1"
  failures=$((failures + 1))
}

check_command() {
  if command -v "$1" >/dev/null 2>&1; then
    pass "command-$1"
  else
    fail "command-$1-missing"
  fi
}

# A separate IP-only DoH certificate uses HTTP-01 on this host. Accept only
# its known challenge-only vhost, never a general HTTP listener for the site.
ipdoh_acme_only() {
  local listener config host status
  listener="$(ss -lntpH 'sport = :80')" || return 1
  [[ "$listener" != *$'\n'* && "$listener" == *'("nginx",'* ]] || return 1
  [[ "$listener" =~ [[:space:]]0\.0\.0\.0:80[[:space:]] ]] || return 1

  # Compare the loaded configuration without recording the machine's IP.
  # Reject other port 80 directives, including IPv6 and inline declarations.
  config="$(awk '
    /^# configuration file / {
      acme = ($0 == "# configuration file /etc/nginx/conf.d/10-ipdoh-acme.conf:")
      next
    }
    {
      sub(/#.*/, "")
      sub(/^[[:space:]]+/, "")
      sub(/[[:space:]]+$/, "")
      if (!length) next
      if (!acme) { other = other " " $0; next }
      if ($1 == "if" && !sub(/"[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+"/, "\"IP\"")) exit 1
      print
    }
    END {
      if (other ~ /[;{}[:space:]]listen[[:space:]]+([^;[:space:]]+:)?0*80[;[:space:]]/) exit 1
    }
  ' <<<"$nginx_config")" || return 1
  [[ "$config" == "$(cat <<'ACME'
server {
listen 80 default_server;
server_name _;
server_tokens off;
access_log off;
if ($host != "IP") { return 404; }
location ~ ^/\.well-known/acme-challenge/[A-Za-z0-9_-]+$ {
root /var/www/ipdoh-acme;
default_type text/plain;
try_files $uri =404;
}
location / { return 404; }
}
ACME
  )" ]] || return 1

  for host in "$public_host" "$admin_host"; do
    status="$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' --max-time 10 \
      --header "Host: $host" http://127.0.0.1/)" || return 1
    [[ "$status" == 404 ]] || return 1
  done
}

printf 'INFO\tcaptured-at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf 'INFO\tpublic-host=%s\n' "$public_host"
printf 'INFO\tadmin-host=%s\n' "$admin_host"

for required_command in nginx systemctl ss curl; do
  check_command "$required_command"
done
if [[ $failures -gt 0 ]]; then
  exit 1
fi

if nginx -t >/dev/null 2>&1; then
  pass "nginx-config-test"
else
  fail "nginx-config-test"
fi

nginx_config="$(nginx -T 2>/dev/null)" || fail "nginx-config-dump"
if (( require_tls )); then
  if grep -Eq '^[[:space:]]*ssl_certificate[[:space:]]+/etc/letsencrypt/live/ditedog-origin/fullchain\.pem;' <<<"$nginx_config"; then
    pass "nginx-origin-certificate"
  else
    fail "nginx-origin-certificate"
  fi
  if systemctl is-enabled --quiet ditedog-renew.timer && systemctl is-active --quiet ditedog-renew.timer \
    && ! systemctl is-failed --quiet ditedog-renew.service; then
    pass "certbot-renewal-timer"
  else
    fail "certbot-renewal-timer"
  fi
fi
for exact_host in "$public_host" "$admin_host"; do
  if grep -Fq "$exact_host" <<<"$nginx_config"; then
    pass "nginx-exact-host-$exact_host"
  else
    fail "nginx-exact-host-$exact_host"
  fi
done

listens="$(ss -lntH)" || fail "host-listeners"
if grep -Eq '[[:space:]][^[:space:]]*:80[[:space:]]' <<<"$listens"; then
  if (( ! require_tls )); then
    pass "host-listen-80"
  elif ipdoh_acme_only; then
    pass "host-port-80-ipdoh-acme-only"
  else
    fail "unexpected-host-listen-80"
  fi
elif (( require_tls )); then
  pass "host-port-80-closed"
else
  fail "host-listen-80"
fi
if grep -Eq '[[:space:]]127\.0\.0\.1:3000[[:space:]]' <<<"$listens" \
  && ! grep -Eq '[[:space:]](0\.0\.0\.0|\*|\[::\]):3000[[:space:]]' <<<"$listens"; then
  pass "app-loopback-3000-only"
else
  fail "app-loopback-3000-only"
fi

ready_status="$(curl --noproxy '*' --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 10 --header "Host: $public_host" http://127.0.0.1:3000/api/health/ready || true)"
if [[ "$ready_status" == "200" ]]; then
  pass "app-ready"
else
  fail "app-ready"
fi
for exact_host in "$public_host" "$admin_host"; do
  if (( require_tls )); then
    tls_status="$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' --max-time 10 \
      --resolve "$exact_host:443:127.0.0.1" "https://$exact_host/" || true)"
    if [[ "$tls_status" =~ ^[23][0-9][0-9]$ ]]; then
      pass "https-origin-$exact_host"
    else
      fail "https-origin-$exact_host"
    fi
  else
    origin_status="$(curl --noproxy '*' --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 10 --header "Host: $exact_host" http://127.0.0.1/ || true)"
    if [[ "$origin_status" =~ ^[23][0-9][0-9]$ ]]; then
      pass "http-origin-$exact_host"
    else
      fail "http-origin-$exact_host"
    fi
  fi
done

if [[ $reload_requested -eq 1 ]]; then
  if [[ $failures -eq 0 ]] && nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
    pass "nginx-safe-reload"
    if nginx -t >/dev/null 2>&1; then
      pass "nginx-config-test-after-reload"
    else
      fail "nginx-config-test-after-reload"
    fi
  else
    fail "nginx-safe-reload"
  fi
else
  printf 'SKIP\tnginx-safe-reload-requires-explicit---reload\n'
fi

if [[ $failures -gt 0 ]]; then
  printf 'RESULT\tFAIL\tfailures=%s\n' "$failures"
  exit 1
fi
printf 'RESULT\tPASS\n'
