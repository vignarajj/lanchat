#!/usr/bin/env bash
# What the service runs: renew the server certificate if it is due, start the server, and check the
# certificate again every day while it runs. Works from a release bundle (server.mjs) or a source
# checkout. Settings come from the environment (PORT, DATA_DIR, CERT_DIR, ...; see docs/OPERATOR_RUNBOOK.md).
#
# The server reloads a renewed certificate by itself (within minutes), so the daily check is all a server
# that stays up for months needs: when this computer's address changes or the certificate nears its end,
# gen-certs.sh makes a new server certificate signed by the same authority, and devices need nothing.
# CERT_RENEW_CHECK_SECONDS changes how often it looks (default one day).
set -euo pipefail
cd "$(dirname "$0")/.."

export CERT_DIR="${CERT_DIR:-$PWD/certs}"
renew() {
  # A separate issuer manages the full chain and private key for DNS mode.
  [ -z "${LANCHAT_HOSTNAME:-}" ] || return 0
  if ! bash scripts/gen-certs.sh --if-needed; then
    echo "[lanchat] could not renew the certificate; keeping the one there is" >&2
  fi
}
renew

( while sleep "${CERT_RENEW_CHECK_SECONDS:-86400}"; do renew; done ) &
checker=$!

if [ -f server.mjs ]; then
  node server.mjs &
else
  pnpm exec tsx server/serve.ts &
fi
server=$!

# The service manager stops this script; pass that on to the server so it can close its connections.
trap 'kill "$server" 2>/dev/null || true' TERM INT HUP
trap 'pkill -P "$checker" 2>/dev/null || true; kill "$checker" 2>/dev/null || true' EXIT

# A trapped signal interrupts wait, so wait until the server is really gone and report how it ended.
status=0
while kill -0 "$server" 2>/dev/null; do
  wait "$server" || status=$?
done
exit "$status"
