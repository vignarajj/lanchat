#!/usr/bin/env bash
# Generates a throwaway self-signed certificate for the Phase 0 spike.
# Covers localhost plus every detected LAN IPv4 address as a SAN, so pilot
# devices see one coherent origin. Trusting this cert on each device is a
# manual, per-device step — see docs/PHASE_0_RUNBOOK.md.
#
# Upgrade path: if mkcert gets installed, it replaces this whole script.

set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p certs

SAN="DNS:localhost,IP:127.0.0.1"
if command -v ipconfig >/dev/null 2>&1; then
  for iface in en0 en1; do
    ip=$(ipconfig getifaddr "$iface" 2>/dev/null) || true
    if [ -n "${ip:-}" ]; then SAN="$SAN,IP:$ip"; fi
  done
  # Any other active IPv4 (e.g. en2, bridge interfaces) as a fallback.
  extra=$(ifconfig 2>/dev/null | awk '/inet / && $2 !~ /^127\./ {print $2}')
  for ip in $extra; do
    case "$SAN" in *"IP:$ip"*) ;; *) SAN="$SAN,IP:$ip";; esac
  done
fi

echo "SAN: $SAN"
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout certs/key.pem -out certs/cert.pem \
  -days 30 \
  -subj "/CN=lanchat-spike" \
  -addext "subjectAltName=${SAN}"

echo
echo "Done. cert: certs/cert.pem  key: certs/key.pem (30 days)"
echo "Distribute certs/cert.pem to devices to install trust — see docs/PHASE_0_RUNBOOK.md."
