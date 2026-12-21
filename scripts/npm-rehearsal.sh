#!/usr/bin/env bash
# Installs the npm package the way a stranger would (a global install into a scratch folder), starts it with
# the `lanchat` command, and checks it over HTTPS. Nothing of the real install or its data is touched.
#   pnpm package && node scripts/package-npm.mjs && bash scripts/npm-rehearsal.sh [path/to/lanchat-x.y.z.tgz]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tgz="${1:-$(ls -t "$root"/release/lanchat-*.tgz | head -1)}"
work="$(mktemp -d)"
port="${REHEARSAL_PORT:-8461}"
server=""
cleanup() { [ -n "$server" ] && kill "$server" 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1" >&2; exit 1; }

npm install -g --prefix "$work/prefix" "$tgz" >"$work/install.log" 2>&1 || { cat "$work/install.log" >&2; fail "npm install -g"; }
lanchat="$work/prefix/bin/lanchat"
[ -x "$lanchat" ] && pass "the lanchat command is installed" || fail "no lanchat command"

version="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1]+"/package.json")).version' "$(dirname "$(dirname "$(readlink -f "$lanchat" 2>/dev/null || echo "$lanchat")")")" 2>/dev/null || true)"
[ -n "$version" ] || version="$(tar -xOzf "$tgz" package/package.json | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')"
[ "$("$lanchat" --version)" = "$version" ] && pass "--version says $version" || fail "--version"
"$lanchat" --help | grep -q "lanchat service install" && pass "--help lists the commands" || fail "--help"

export LANCHAT_HOME="$work/home"
"$lanchat" where | grep -q "$work/home/certs" && pass "where shows the folders" || fail "where"

PORT="$port" "$lanchat" >"$work/server.log" 2>&1 &
server=$!
for _ in $(seq 1 40); do
  curl -sk --max-time 2 "https://127.0.0.1:$port/health" 2>/dev/null | grep -q '"ok":true' && break
  sleep 1
done
curl -sk --max-time 2 "https://127.0.0.1:$port/health" | grep -q '"ok":true' && pass "the server answers /health" || { cat "$work/server.log" >&2; fail "server did not start"; }
[ -f "$work/home/certs/ca.pem" ] && [ -f "$work/home/certs/cert.pem" ] && pass "certificates were made in the home folder" || fail "no certificates"
[ -d "$work/home/data" ] && pass "data folder exists" || fail "no data folder"
if find "$work/prefix" -name 'ca-key.pem' -o -name 'key.pem' | grep -q .; then fail "a key was written inside the program folder"; else pass "no key inside the program folder"; fi
LANCHAT_URL="https://127.0.0.1:$port" node "$root/scripts/verify-bundle.mjs" | tail -1 | grep -q "checks passed" && pass "the usual bundle checks pass" || fail "verify-bundle"

kill "$server"; wait "$server" 2>/dev/null || true; server=""
"$lanchat" admin status 2>&1 | grep -qi "passcode" && pass "lanchat admin reaches the server's admin command" || fail "admin"
echo "[npm-rehearsal] all checks passed"
