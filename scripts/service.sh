#!/usr/bin/env bash
# Runs LAN Chat as a service that starts at login and comes back by itself if it stops.
#
#   bash scripts/service.sh install     write the service and start it (macOS launchd, Linux systemd --user)
#   bash scripts/service.sh status      is it running, and what does /health say
#   bash scripts/service.sh logs        the last lines of its log
#   bash scripts/service.sh uninstall   stop it and remove the service
#
# Settings the server reads (PORT, DATA_DIR, CERT_DIR, LANCHAT_HOSTNAME, LINK_PREVIEWS, ROOM_DISCOVERY, AI_ORIGINS, and for the
# certificate check CERT_RENEW_CHECK_SECONDS and CERT_CHECK_MS) are
# copied into the service from the environment of the `install` command. Run `install` again to change them.
# SERVICE_NAME names the service (default "lanchat"); give another to run a second copy.
#
# Nothing here needs sudo. To start before anyone logs in, see docs/SERVER_OPERATIONS.md.

set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
name="${SERVICE_NAME:-lanchat}"
port="${PORT:-8443}"
node_bin="$(command -v node || true)"
kept_env=(PORT DATA_DIR CERT_DIR LANCHAT_HOSTNAME LINK_PREVIEWS ROOM_DISCOVERY AI_ORIGINS MAX_SOCKETS_PER_IP ONE_USER_PER_IP LANCHAT_VERSION CERT_RENEW_CHECK_SECONDS CERT_CHECK_MS)

case "$(uname -s)" in
  Darwin) kind=launchd ;;
  Linux) kind=systemd ;;
  *) echo "Only macOS and Linux are supported." >&2; exit 1 ;;
esac

label="com.${name}.server"
plist="$HOME/Library/LaunchAgents/$label.plist"
unit="$HOME/.config/systemd/user/$name.service"
log_dir="$HOME/Library/Logs/$name"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

health() {
  if [ -n "${LANCHAT_HOSTNAME:-}" ]; then
    curl --noproxy '*' -fsS --max-time 3 --resolve "$LANCHAT_HOSTNAME:$port:127.0.0.1" \
      "https://$LANCHAT_HOSTNAME:$port/health" 2>/dev/null || true
  else
    curl --noproxy '*' -sk --max-time 3 "https://127.0.0.1:$port/health" 2>/dev/null || true
  fi
}

wait_healthy() {
  for _ in $(seq 1 30); do
    if health | grep -q '"ok":true'; then return 0; fi
    sleep 1
  done
  return 1
}

# `bootout` returns while the old server is still stopping, and `bootstrap` fails until it has gone.
stop_launchd() {
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  for _ in $(seq 1 150); do
    launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 || return 0
    sleep 0.2
  done
}

install_launchd() {
  mkdir -p "$(dirname "$plist")" "$log_dir"
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "  <key>Label</key><string>$(xml "$label")</string>"
    echo '  <key>ProgramArguments</key><array>'
    echo "    <string>/bin/bash</string><string>$(xml "$here/scripts/run-server.sh")</string>"
    echo '  </array>'
    echo "  <key>WorkingDirectory</key><string>$(xml "$here")</string>"
    echo '  <key>EnvironmentVariables</key><dict>'
    echo "    <key>PATH</key><string>$(xml "$(dirname "$node_bin"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin")</string>"
    for var in "${kept_env[@]}"; do
      if [ -n "${!var:-}" ]; then echo "    <key>$var</key><string>$(xml "${!var}")</string>"; fi
    done
    echo '  </dict>'
    echo '  <key>RunAtLoad</key><true/>'
    echo '  <key>KeepAlive</key><true/>'
    echo '  <key>ThrottleInterval</key><integer>5</integer>'
    echo "  <key>StandardOutPath</key><string>$(xml "$log_dir/server.log")</string>"
    echo "  <key>StandardErrorPath</key><string>$(xml "$log_dir/server.log")</string>"
    echo '</dict></plist>'
  } > "$plist"
  plutil -lint "$plist" >/dev/null
  stop_launchd
  launchctl bootstrap "gui/$(id -u)" "$plist"
  launchctl enable "gui/$(id -u)/$label"
  launchctl kickstart -k "gui/$(id -u)/$label" >/dev/null 2>&1 || true
}

install_systemd() {
  mkdir -p "$(dirname "$unit")"
  {
    echo "[Unit]"
    echo "Description=LAN Chat server ($name)"
    echo "After=network-online.target"
    echo "Wants=network-online.target"
    echo
    echo "[Service]"
    echo "WorkingDirectory=$here"
    echo "ExecStart=/bin/bash $here/scripts/run-server.sh"
    echo "Environment=PATH=$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    for var in "${kept_env[@]}"; do
      if [ -n "${!var:-}" ]; then echo "Environment=\"$var=${!var}\""; fi
    done
    echo "Restart=always"
    echo "RestartSec=5"
    echo "# SIGTERM lets the server close its connections and remove its pid file."
    echo "KillSignal=SIGTERM"
    echo "TimeoutStopSec=15"
    echo
    echo "[Install]"
    echo "WantedBy=default.target"
  } > "$unit"
  systemctl --user daemon-reload
  systemctl --user enable "$name.service" >/dev/null 2>&1
  systemctl --user restart "$name.service"
}

case "${1:-}" in
  install)
    [ -n "$node_bin" ] || { echo "node is not on the PATH." >&2; exit 1; }
    if [ ! -f "$here/server.mjs" ] && [ ! -d "$here/node_modules" ]; then
      echo "Nothing to run here: no server.mjs (a release bundle) and no node_modules (run pnpm install)." >&2
      exit 1
    fi
    "install_$kind"
    if wait_healthy; then
      echo "Running: $(health)"
    else
      echo "Installed, but https://${LANCHAT_HOSTNAME:-127.0.0.1}:$port/health did not answer within 30 seconds. See: bash scripts/service.sh logs" >&2
      exit 1
    fi
    echo "It starts at login and restarts itself if it stops."
    if [ "$kind" = systemd ]; then echo "To start it at boot with nobody logged in: sudo loginctl enable-linger $USER"; fi
    ;;
  status)
    if [ "$kind" = launchd ]; then launchctl print "gui/$(id -u)/$label" 2>/dev/null | grep -E "state =|pid =|last exit|runs =" || echo "not installed"
    else systemctl --user status "$name.service" --no-pager 2>&1 | head -8; fi
    echo "health: $(health)"
    ;;
  logs)
    if [ "$kind" = launchd ]; then tail -n 40 "$log_dir/server.log"
    else journalctl --user -u "$name.service" -n 40 --no-pager; fi
    ;;
  uninstall)
    if [ "$kind" = launchd ]; then
      stop_launchd
      rm -f "$plist"
    else
      systemctl --user disable --now "$name.service" 2>/dev/null || true
      rm -f "$unit"
      systemctl --user daemon-reload
    fi
    echo "Removed. Your data and certificates are untouched."
    ;;
  *)
    sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
