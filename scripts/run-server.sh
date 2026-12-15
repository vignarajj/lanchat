#!/usr/bin/env bash
# What the service runs: renew the server certificate if it is due, then start the server.
# Works from a release bundle (server.mjs) or a source checkout. Settings come from the
# environment (PORT, DATA_DIR, CERT_DIR, ...; see docs/OPERATOR_RUNBOOK.md).
set -euo pipefail
cd "$(dirname "$0")/.."

export CERT_DIR="${CERT_DIR:-$PWD/certs}"
if ! bash scripts/gen-certs.sh --if-needed; then
  echo "[lanchat] could not renew the certificate; starting with the one there is" >&2
fi

if [ -f server.mjs ]; then
  exec node server.mjs
else
  exec pnpm exec tsx server/serve.ts
fi
