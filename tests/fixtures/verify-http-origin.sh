#!/usr/bin/env bash
# Exercise the real verifier with no network, service manager, or host config.
set -uo pipefail
nginx() {
  [[ "$1" == -T ]] || return 0
  cat <<'CONFIG'
# configuration file /etc/nginx/conf.d/website.conf:
server_name public.example.test admin.example.test;
ssl_certificate /etc/letsencrypt/live/ditedog-origin/fullchain.pem;
# listen 80;
CONFIG
  echo "$extra"
  [[ "$mode" == acme ]] || return 0
  cat <<'CONFIG'
# configuration file /etc/nginx/conf.d/10-ipdoh-acme.conf:
server {
    listen 80 default_server;
    server_name _;
    server_tokens off;
    access_log off;
    if ($host != "192.0.2.1") { return 404; }
    location ~ ^/\.well-known/acme-challenge/[A-Za-z0-9_-]+$ {
        root /var/www/ipdoh-acme;
        default_type text/plain;
        try_files $uri =404;
    }
CONFIG
  echo "    location / { $fallback }"
  echo '}'
}
systemctl() {
  [[ "$1" != is-failed ]]
}
ss() {
  [[ "$1" == -lntH ]] && echo 'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:*'
  [[ "$mode" == closed ]] || echo "LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:((\"$owner\",pid=1,fd=5))"
}
curl() {
  case "$*" in
    *"Host: public.example.test http://127.0.0.1/") echo "$web" ;;
    *"Host: admin.example.test http://127.0.0.1/") echo "$admin" ;;
    *) echo 200 ;;
  esac
}
check() {
  local expected="$1" marker="$2" result rc
  shift 2
  result="$(source deploy/host/verify-http-origin.sh --public-host public.example.test --admin-host admin.example.test "$@")"
  rc=$?
  if [[ $rc != "$expected" || "$result" != *"$marker"* ]]; then
    printf 'Expected %s at line %d, got exit %d\n%s\n' "$marker" "${BASH_LINENO[0]}" "$rc" "$result" >&2
    exit 1
  fi
}

mode=acme owner=nginx extra='' fallback='return 404;' web=404 admin=404
check 0 host-port-80-ipdoh-acme-only
mode=closed check 0 host-port-80-closed
mode=other check 1 unexpected-host-listen-80
owner=other check 1 unexpected-host-listen-80
extra='listen 80;' check 1 unexpected-host-listen-80
extra='server { listen [::]:80; }' check 1 unexpected-host-listen-80
fallback='proxy_pass http://app;' check 1 unexpected-host-listen-80
web=200 check 1 unexpected-host-listen-80
admin=302 check 1 unexpected-host-listen-80
mode=other web=200 admin=302 check 0 host-listen-80 --http-only
mode=closed web=200 admin=302 check 1 host-listen-80 --http-only
