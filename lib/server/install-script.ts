/**
 * The script behind the server page's install command:
 *
 *   curl -fsSL <app>/api/agent/v1/install.sh | sudo bash -s -- --token <token>
 *
 * It checks the machine, downloads the agent, enrolls it with the one-time
 * token and runs it as a systemd service. Running it again (with a new
 * token) reinstalls and reconnects the agent.
 */
export function installScript(appUrl: string) {
  const url = appUrl.replace(/\/+$/, "");
  // Single-quoted in bash: the URL can't contain a quote (it comes from APP_URL).
  return `#!/usr/bin/env bash
# Emanet Backup: installs the backup agent on this server.
set -euo pipefail

APP_URL='${url.replaceAll("'", "")}'
TOKEN=""
DIR=/opt/emanet
CONFIG_DIR=/etc/emanet
DATA_DIR=/var/lib/emanet
SERVICE=emanet-agent
OLD=rossel-bridge

say() { printf '\\033[1m%s\\033[0m\\n' "$*"; }
die() { printf '\\033[31mError:\\033[0m %s\\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --token) TOKEN="\${2:-}"; shift 2 ;;
    *) die "Unknown option: $1" ;;
  esac
done

[ -n "$TOKEN" ] || die "Missing --token. Copy the whole command from the server's page."
[ "$(id -u)" -eq 0 ] || die "Run this as root (the command uses sudo)."
[ "$(uname -s)" = "Linux" ] || die "The agent runs on Linux."

NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || die "Node.js 20 or newer is needed. On Ubuntu/Debian: https://github.com/nodesource/distributions"
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node.js 20 or newer is needed (found $("$NODE_BIN" -v))."

command -v tar >/dev/null 2>&1 || say "Note: tar is missing; folder backups need it (apt install tar)."
command -v mysqldump >/dev/null 2>&1 || command -v mariadb-dump >/dev/null 2>&1 \\
  || say "Note: mysqldump is missing; MySQL backups need it (apt install mysql-client or mariadb-client)."
command -v mysql >/dev/null 2>&1 || command -v mariadb >/dev/null 2>&1 \\
  || say "Note: the mysql client is missing; MySQL restores need it (apt install mysql-client or mariadb-client)."
command -v pg_dump >/dev/null 2>&1 && command -v psql >/dev/null 2>&1 \\
  || say "Note: pg_dump or psql is missing; PostgreSQL backups and restores need them (apt install postgresql-client)."

say "Downloading the agent from $APP_URL"
install -d -m 755 "$DIR"
install -d -m 700 "$CONFIG_DIR" "$DATA_DIR"
curl -fsSL "$APP_URL/api/agent/v1/agent.js" -o "$DIR/agent.js.new"
mv "$DIR/agent.js.new" "$DIR/agent.js"
chmod 644 "$DIR/agent.js"

say "Connecting to Emanet"
EMANET_CONFIG="$CONFIG_DIR/agent.json" "$NODE_BIN" "$DIR/agent.js" enroll --url "$APP_URL" --token "$TOKEN"

# An agent installed under the app's old name is replaced by this one.
if [ -d "/etc/$OLD" ]; then
  say "Removing the old $OLD agent"
  systemctl disable --now "$OLD-agent" >/dev/null 2>&1 || true
  rm -f "/etc/systemd/system/$OLD-agent.service"
  rm -rf "/opt/$OLD" "/etc/$OLD" "/var/lib/$OLD/tmp"
  rmdir "/var/lib/$OLD/safety" "/var/lib/$OLD" 2>/dev/null || true
  [ ! -d "/var/lib/$OLD" ] || say "Kept: safety copies from earlier restores, in /var/lib/$OLD/safety"
fi

if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=Emanet agent
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=$NODE_BIN $DIR/agent.js run
Restart=on-failure
RestartSec=10
# 78: the token was revoked; restarting won't help.
RestartPreventExitStatus=78
# Stopping during a restore undoes it first, so its database client must keep running.
KillMode=mixed
TimeoutStopSec=15min
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1
  systemctl restart "$SERVICE"
  say "Done. The agent runs as the $SERVICE service:"
  echo "  systemctl status $SERVICE"
  echo "  journalctl -u $SERVICE -f"
else
  say "Enrolled. systemd isn't running here, so start the agent yourself:"
  echo "  $NODE_BIN $DIR/agent.js run"
fi
`;
}
