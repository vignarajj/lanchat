#!/usr/bin/env bash
# Makes the certificates the server uses, in certs/ (never committed):
#
#   ca.pem / ca-key.pem   a small local authority, valid 10 years. Install ca.pem ONCE on each
#                         device (the app serves it at /lanchat.crt). Keep ca-key.pem on the server.
#   cert.pem / key.pem    the server certificate, signed by that authority, valid 1 year, naming
#                         localhost and this computer's current LAN addresses.
#
# Because devices trust the authority, renewing the server certificate (it ends, or the computer's
# address changes) does not need anything done on any device.
#
#   bash scripts/gen-certs.sh               make everything that is missing, and a new server certificate
#   bash scripts/gen-certs.sh --if-needed   make a new server certificate only if the current one ends
#                                           within 30 days, names too few addresses, or is not signed by
#                                           the authority (safe to run from cron or a service start)
#   EXTRA_SAN="DNS:chat.lan,IP:10.0.0.5" bash scripts/gen-certs.sh   name more hosts or addresses
#
# A certificate of your own (cert.pem + key.pem from a company or public authority) is never replaced:
# only certificates this script made are.
#
# Works on macOS and Linux. If mkcert is installed it can replace this whole script.

set -euo pipefail
cd "$(dirname "$0")/.."
CERTS="${CERT_DIR:-$PWD/certs}"
mkdir -p "$CERTS"
cd "$CERTS"
only_if_needed=false
[ "${1:-}" = "--if-needed" ] && only_if_needed=true

# Did this script make cert.pem? Its authority signed it, or it is the self-signed one of the first
# version. Anything else, unreadable included, was put here by someone and is not ours to replace.
made_here() {
  local who
  who=$(openssl x509 -in cert.pem -noout -issuer 2>/dev/null) || return 1
  case "$who" in
    *"LAN Chat local authority"* | *lanchat-spike*) return 0 ;;
  esac
  return 1
}
if [ -s cert.pem ] && ! made_here; then
  echo "$CERTS/cert.pem was not made by LAN Chat, so it is left as it is. Renew it where it came from."
  if $only_if_needed; then exit 0; fi
  echo "To have LAN Chat make certificates instead, move cert.pem and key.pem (and ca.pem if there is one) somewhere safe, then run this again." >&2
  exit 1
fi
chmod 700 "$CERTS"

# A service has a short PATH; ifconfig and ip live in the sbin folders.
export PATH="$PATH:/sbin:/usr/sbin"

CA_DAYS=3650
LEAF_DAYS=365
RENEW_WITHIN_DAYS=30

# Every IPv4 address of this computer except loopback, one per line.
lan_addresses() {
  if command -v ifconfig >/dev/null 2>&1; then
    ifconfig 2>/dev/null | awk '/inet / && $2 !~ /^127\./ && $2 !~ /^169\.254\./ {print $2}'
  elif command -v ip >/dev/null 2>&1; then
    ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1
  fi
}

SAN="DNS:localhost,IP:127.0.0.1"
for ip in $(lan_addresses | sort -u); do SAN="$SAN,IP:$ip"; done
if [ -n "${EXTRA_SAN:-}" ]; then SAN="$SAN,$EXTRA_SAN"; fi

# Does the current server certificate need replacing? Prints why, and returns 0 when it does.
needs_new() {
  [ -s cert.pem ] && [ -s key.pem ] || { echo "there is no server certificate yet"; return 0; }
  [ -s ca.pem ] || { echo "there is no authority yet"; return 0; }
  openssl verify -CAfile ca.pem cert.pem >/dev/null 2>&1 || { echo "the server certificate is not signed by the authority"; return 0; }
  openssl x509 -in cert.pem -noout -checkend $((RENEW_WITHIN_DAYS * 86400)) >/dev/null || { echo "the server certificate ends within $RENEW_WITHIN_DAYS days"; return 0; }
  local have
  # -text, not -ext: the openssl that comes with macOS has no -ext.
  have=$(openssl x509 -in cert.pem -noout -text 2>/dev/null || true)
  for entry in $(echo "$SAN" | tr ',' ' '); do
    case "$entry" in
      IP:*) case "$have" in *"IP Address:${entry#IP:}"*) ;; *) echo "the server certificate does not name ${entry#IP:}"; return 0;; esac ;;
    esac
  done
  return 1
}

if $only_if_needed; then
  if reason=$(needs_new); then echo "Renewing: $reason."; else
    echo "The server certificate is fine ($(openssl x509 -in cert.pem -noout -enddate))."
    exit 0
  fi
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

new_authority=false
if [ ! -s ca.pem ] || [ ! -s ca-key.pem ]; then
  new_authority=true
  # Devices are asked to trust this authority, so it may only vouch for this network: private
  # addresses, localhost, and whatever this computer is called now. Without that, anyone who got
  # ca-key.pem (it is in every backup) could impersonate any website to every device that installed it.
  constraints="permitted;DNS:localhost,permitted;DNS:.local,permitted;IP:127.0.0.1/255.255.255.255"
  constraints="$constraints,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0"
  constraints="$constraints,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:100.64.0.0/255.192.0.0"
  for entry in $(echo "$SAN" | tr ',' ' '); do
    case "$entry" in
      IP:*) constraints="$constraints,permitted;$entry/255.255.255.255" ;;
      DNS:*) [ "$entry" = "DNS:localhost" ] || constraints="$constraints,permitted;$entry" ;;
    esac
  done
  # Each authority has its own name: Firefox cannot get past the certificate error on a server whose
  # authority has the same name as one the device already trusts.
  openssl req -x509 -newkey rsa:3072 -nodes \
    -keyout ca-key.pem -out ca.pem \
    -days "$CA_DAYS" -subj "/CN=LAN Chat local authority $(openssl rand -hex 3)" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,$constraints" 2>/dev/null
  chmod 600 ca-key.pem
fi

echo "SAN: $SAN"
openssl req -new -newkey rsa:2048 -nodes \
  -keyout "$work/key.pem" -out "$work/server.csr" \
  -subj "/CN=lanchat" 2>/dev/null
cat > "$work/ext.cnf" <<EOF
subjectAltName=$SAN
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
EOF
openssl x509 -req -in "$work/server.csr" \
  -CA ca.pem -CAkey ca-key.pem -set_serial "0x$(openssl rand -hex 16)" \
  -out "$work/cert.pem" -days "$LEAF_DAYS" -extfile "$work/ext.cnf" 2>/dev/null
chmod 600 "$work/key.pem" ca-key.pem
# Put both in place together, so a running server never sees a new key with an old certificate.
mv "$work/key.pem" key.pem
mv "$work/cert.pem" cert.pem

echo
echo "Done."
echo "  server certificate: $CERTS/cert.pem + key.pem ($LEAF_DAYS days)"
if $new_authority; then
  echo "  NEW authority: $CERTS/ca.pem. Every device must install it (open https://<this computer>:8443/lanchat.crt)."
  echo "  A new authority is made once. Renewing the server certificate later needs nothing on devices."
else
  echo "  authority kept ($CERTS/ca.pem): devices that already trust it need nothing."
fi
echo "  The running server picks up a renewed certificate by itself (or send it SIGHUP)."
