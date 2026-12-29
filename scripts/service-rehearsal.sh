#!/usr/bin/env bash
# Proves the service really does what scripts/service.sh says, on this computer: install it from a
# release bundle, kill the server hard, and watch it come back; install it again over itself;
# then let it renew an ending certificate by itself; then remove it. Uses its own name and port, so a real
# service is untouched.
#
#   pnpm package && bash scripts/service-rehearsal.sh release/lanchat-0.14.0
#
# Needs a user session that can run services (a logged-in Mac, or Linux with systemd --user).

set -euo pipefail
bundle="$(cd "${1:?usage: service-rehearsal.sh <bundle folder>}" && pwd)"
export SERVICE_NAME=lanchat-rehearsal
export PORT="${PORT:-$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')}"
work="$(mktemp -d)"
export DATA_DIR="$work/data" CERT_DIR="$work/certs"
# Look for a due certificate every 3 seconds (a real service looks once a day) and reload within 2.
export CERT_RENEW_CHECK_SECONDS=3 CERT_CHECK_MS=2000
cd "$bundle"

pass=0; failed=0
check() { if [ "$2" = ok ]; then echo "  PASS $1"; pass=$((pass+1)); else echo "  FAIL $1"; failed=$((failed+1)); fi; }

main_pid() {
  if [ "$(uname -s)" = Darwin ]; then
    launchctl print "gui/$(id -u)/com.$SERVICE_NAME.server" 2>/dev/null | awk '/^[[:space:]]+pid = /{print $3}'
  else
    systemctl --user show "$SERVICE_NAME.service" -p MainPID --value 2>/dev/null | grep -v '^0$' || true
  fi
}
healthy() { curl -sk --max-time 2 "https://127.0.0.1:$PORT/health" | grep -q '"ok":true'; }
wait_healthy() { for _ in $(seq 1 40); do healthy && return 0; sleep 1; done; return 1; }
health_field() { curl -sk "https://127.0.0.1:$PORT/health" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(eval("(x=>"+process.argv[1]+")")(JSON.parse(d))))' "$1"; }
cleanup() { bash scripts/service.sh uninstall >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT

echo "service rehearsal on $(uname -s), port $PORT"
bash scripts/service.sh install >/dev/null 2>&1 && check "installs and answers /health" ok || check "installs and answers /health" no
first="$(main_pid)"
[ -n "$first" ] && check "has a running server process" ok || check "has a running server process" no

kill -9 "$first" 2>/dev/null || true
sleep 1
if wait_healthy && [ "$(main_pid)" != "$first" ] && [ -n "$(main_pid)" ]; then check "comes back after kill -9, as a new process" ok; else check "comes back after kill -9, as a new process" no; fi

for n in 1 2; do kill -9 "$(main_pid)" 2>/dev/null || true; sleep 1; done
wait_healthy && check "keeps coming back after repeated kills" ok || check "keeps coming back after repeated kills" no

# Upgrading an npm install is `install` again while the old server is still running (docs/INSTALL.md).
before="$(main_pid)"
if bash scripts/service.sh install >/dev/null 2>&1 && wait_healthy && [ -n "$(main_pid)" ] && [ "$(main_pid)" != "$before" ]; then check "installs again over the running service" ok; else check "installs again over the running service" no; fi

# A certificate that ends in 4 days, signed by the same authority, then another hard stop: the restart renews it.
openssl req -new -newkey rsa:2048 -nodes -keyout "$CERT_DIR/key.pem" -out "$work/s.csr" -subj /CN=x 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\n' > "$work/e.cnf"
openssl x509 -req -in "$work/s.csr" -CA "$CERT_DIR/ca.pem" -CAkey "$CERT_DIR/ca-key.pem" -set_serial 0x77 -out "$CERT_DIR/cert.pem" -days 4 -extfile "$work/e.cnf" 2>/dev/null
kill -9 "$(main_pid)" 2>/dev/null || true
sleep 1
wait_healthy || true
days="$(health_field 'x.certificate.daysLeft' 2>/dev/null || echo 0)"
[ "${days:-0}" -gt 300 ] && check "an ending certificate is renewed by the restart ($days days left)" ok || check "an ending certificate is renewed by the restart (${days:-?} days left)" no

# The daily check, without a restart: the certificate ends in 4 days again, the same process keeps running,
# and the check renews it and the server loads it.
pid_before="$(main_pid)"
openssl req -new -newkey rsa:2048 -nodes -keyout "$CERT_DIR/key.pem" -out "$work/s2.csr" -subj /CN=x 2>/dev/null
openssl x509 -req -in "$work/s2.csr" -CA "$CERT_DIR/ca.pem" -CAkey "$CERT_DIR/ca-key.pem" -set_serial 0x78 -out "$CERT_DIR/cert.pem" -days 4 -extfile "$work/e.cnf" 2>/dev/null
days=0
for _ in $(seq 1 30); do
  days="$(health_field 'x.certificate.daysLeft' 2>/dev/null || echo 0)"
  [ "${days:-0}" -gt 300 ] && break
  sleep 1
done
[ "${days:-0}" -gt 300 ] && [ "$(main_pid)" = "$pid_before" ] && check "the daily check renews an ending certificate while the server keeps running ($days days left)" ok || check "the daily check renews an ending certificate while the server keeps running (${days:-?} days left)" no

bash scripts/service.sh uninstall >/dev/null 2>&1
sleep 1
healthy && check "uninstall stops the server" no || check "uninstall stops the server" ok

echo "$pass passed, $failed failed."
[ "$failed" -eq 0 ]
