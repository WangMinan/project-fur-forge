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

nginx_config="$(nginx -T 2>&1)"
if grep -Eq '(^|[[:space:]])listen[[:space:]]+([^;[:space:]]*:)?80([[:space:]]|;)' <<<"$nginx_config"; then
  pass "nginx-listen-80-configured"
else
  fail "nginx-listen-80-configured"
fi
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

listens="$(ss -lntH)"
if grep -Eq '[[:space:]](0\.0\.0\.0|\*|\[::\]):80[[:space:]]' <<<"$listens"; then
  pass "host-listen-80"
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
  origin_status="$(curl --noproxy '*' --silent --show-error --output /dev/null --write-out '%{http_code}' --max-time 10 --header "Host: $exact_host" http://127.0.0.1/ || true)"
  if [[ "$origin_status" =~ ^[23][0-9][0-9]$ ]]; then
    pass "http-origin-$exact_host"
  else
    fail "http-origin-$exact_host"
  fi
  if (( require_tls )); then
    tls_status="$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' --max-time 10 \
      --resolve "$exact_host:443:127.0.0.1" "https://$exact_host/" || true)"
    if [[ "$tls_status" =~ ^[23][0-9][0-9]$ ]]; then
      pass "https-origin-$exact_host"
    else
      fail "https-origin-$exact_host"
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
