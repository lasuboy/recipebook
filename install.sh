#!/usr/bin/env bash
# Installs, upgrades or removes the recipe book on Linux (systemd, glibc; x64 or arm64).
#
#   curl -fsSL https://raw.githubusercontent.com/lasuboy/recipebook/main/install.sh | sudo bash
#
# Options (when piping, pass them after "bash -s --"):
#   --version 1.1.0   install that release instead of the latest
#   --file PATH       install an executable downloaded earlier (no internet needed)
#   --port 8080       port for a new installation (default 8080)
#   --uninstall       remove the service and the executable, keep the data
#   --purge           with --uninstall, also delete the database and settings
#
# Layout (same as in the README): the executable and settings/settings.env in
# /opt/recipebook, the database in /var/lib/recipebook, a "recipebook" system user and
# the recipebook.service systemd unit. Running the script again upgrades the executable,
# keeps the settings and the database, and rewrites the unit (changes go in a drop-in).
#
# The release file names (recipebook-v<version>-linux-<arch>) come from lib/release.js.

set -euo pipefail

REPO="${RECIPEBOOK_REPO:-lasuboy/recipebook}"
APP=recipebook
SERVICE_USER=recipebook
INSTALL_DIR=/opt/recipebook
DATA_DIR=/var/lib/recipebook
UNIT_FILE=/etc/systemd/system/recipebook.service
API_URL=https://api.github.com
DEFAULT_PORT=8080

info() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mWarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# 0 when version $1 is older than $2.
version_lt() {
    [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n 1)" = "$1" ]
}

# Prints the version an executable reports ("recipebook 1.1.0" -> "1.1.0"), or nothing.
executable_version() {
    local output
    output="$(timeout 20 "$1" --version 2>/dev/null || true)"
    case "$output" in
        "$APP "[0-9]*) printf '%s\n' "${output#"$APP "}" ;;
    esac
}

check_system() {
    [ "$(id -u)" -eq 0 ] || die "Run as root, e.g. with sudo."
    [ "$(uname -s)" = Linux ] || die "This script is for Linux."
    command -v systemctl >/dev/null 2>&1 || die "systemd is required."
    case "$(uname -m)" in
        x86_64 | amd64) ARCH=x64 ;;
        aarch64 | arm64) ARCH=arm64 ;;
        *) die "Unsupported processor: $(uname -m). Releases are built for x64 and arm64." ;;
    esac
    if ldd --version 2>&1 | grep -qi musl; then
        die "musl-based systems such as Alpine are not supported; use Debian, Ubuntu or Raspberry Pi OS."
    fi
}

# Downloads the release file for this processor to $1 and checks its SHA-256 checksum.
download() {
    local target="$1" json auth=()
    command -v curl >/dev/null 2>&1 || die "curl is required: sudo apt install curl"
    command -v python3 >/dev/null 2>&1 || die "python3 is required: sudo apt install python3"
    # Only needed while the repository is private.
    if [ -n "${GITHUB_TOKEN:-}" ]; then auth=(-H "Authorization: Bearer $GITHUB_TOKEN"); fi

    local release_url="$API_URL/repos/$REPO/releases/latest"
    [ -n "$VERSION" ] && release_url="$API_URL/repos/$REPO/releases/tags/v${VERSION#v}"
    json="$WORK_DIR/release.json"
    info "Looking up $( [ -n "$VERSION" ] && echo "version ${VERSION#v}" || echo "the latest release" ) of $REPO"
    curl -fsSL "${auth[@]}" -H "Accept: application/vnd.github+json" -o "$json" "$release_url" \
        || die "Could not read the release from GitHub (${release_url})."

    local fields
    fields="$(python3 - "$json" "-linux-$ARCH" <<'PY'
import json, sys
release = json.load(open(sys.argv[1]))
suffix = sys.argv[2]
for asset in release.get("assets", []):
    if asset["name"].lower().endswith(suffix):
        digest = asset.get("digest") or ""
        print("\t".join([release["tag_name"], asset["name"], asset["url"],
                         asset["browser_download_url"],
                         digest[7:] if digest.startswith("sha256:") else ""]))
        break
PY
)"
    [ -n "$fields" ] || die "The release has no file for linux-$ARCH."
    local tag name api_url download_url sha256
    IFS=$'\t' read -r tag name api_url download_url sha256 <<<"$fields"

    info "Downloading $name ($tag)"
    if [ -n "${GITHUB_TOKEN:-}" ]; then
        # curl does not send the token on to the redirected download address.
        curl -fL --progress-bar "${auth[@]}" -H "Accept: application/octet-stream" -o "$target" "$api_url"
    else
        curl -fL --progress-bar -o "$target" "$download_url"
    fi || die "Download failed."

    if [ -n "$sha256" ]; then
        printf '%s  %s\n' "$sha256" "$target" | sha256sum -c --quiet - \
            || die "The downloaded file does not match its SHA-256 checksum."
    else
        warn "The release lists no checksum for $name; it was not verified."
    fi
}

uninstall() {
    info "Removing the recipe book service"
    if systemctl list-unit-files recipebook.service >/dev/null 2>&1; then
        systemctl disable --now recipebook.service 2>/dev/null || true
    fi
    rm -f "$UNIT_FILE"
    systemctl daemon-reload
    rm -f "$INSTALL_DIR/$APP" "$INSTALL_DIR/$APP.old" "$INSTALL_DIR/$APP.update"
    if [ "$PURGE" = 1 ]; then
        info "Deleting the database and settings"
        rm -rf "$DATA_DIR" "$INSTALL_DIR"
        id "$SERVICE_USER" >/dev/null 2>&1 && userdel "$SERVICE_USER"
    else
        info "Kept the database in $DATA_DIR and the settings in $INSTALL_DIR/settings"
        info "(run again with --uninstall --purge to delete them too)"
    fi
}

write_unit() {
    cat >"$1" <<EOF
# Written by install.sh, which replaces this file when it runs again.
# Put your own changes in a drop-in instead: sudo systemctl edit recipebook
[Unit]
Description=Recipe book
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$INSTALL_DIR
ExecStart=$INSTALL_DIR/$APP
Environment=NODE_ENV=production
Environment=DB_PATH=$DATA_DIR/app.db
# The executable unpacks its SQLite library on start, by default to ~/.cache, which
# ProtectHome hides (and the user's home may not exist). /var/cache/recipebook is
# created by CacheDirectory and owned by the service user.
CacheDirectory=$APP
Environment=PKG_NATIVE_CACHE_PATH=/var/cache/$APP
# The in-app update exits with status 75; systemd then starts the new version.
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
# The in-app update replaces the executable, so its folder must stay writable.
ReadWritePaths=$INSTALL_DIR $DATA_DIR

[Install]
WantedBy=multi-user.target
EOF
}

install_app() {
    local new="$WORK_DIR/$APP"
    if [ -n "$FILE" ]; then
        [ -f "$FILE" ] || die "File not found: $FILE"
        cp "$FILE" "$new"
    else
        download "$new"
    fi
    chmod 755 "$new"

    local new_version current_version=""
    new_version="$(executable_version "$new")"
    [ -n "$new_version" ] || die "The file is not a recipe book executable for linux-$ARCH."
    if [ -x "$INSTALL_DIR/$APP" ]; then
        current_version="$(executable_version "$INSTALL_DIR/$APP")"
    fi
    if [ -n "$current_version" ] && version_lt "$new_version" "$current_version"; then
        die "Version $current_version is installed; $new_version is older and might not understand its database."
    fi

    if ! id "$SERVICE_USER" >/dev/null 2>&1; then
        info "Creating the system user $SERVICE_USER"
        useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
    fi
    install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 755 "$INSTALL_DIR" "$INSTALL_DIR/settings"
    install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 750 "$DATA_DIR"

    local settings="$INSTALL_DIR/settings/settings.env"
    if [ ! -f "$settings" ]; then
        printf 'PORT=%s\n' "${PORT:-$DEFAULT_PORT}" >"$settings"
        chown "$SERVICE_USER:$SERVICE_USER" "$settings"
    elif [ -n "$PORT" ]; then
        warn "Kept the existing $settings; edit PORT there to change the port."
    fi

    # Also stops a service that keeps failing and restarting, which is not "active".
    if [ -f "$UNIT_FILE" ]; then
        info "Stopping the service${current_version:+ (version $current_version)}"
        systemctl stop recipebook.service 2>/dev/null || true
    fi
    install -o "$SERVICE_USER" -g "$SERVICE_USER" -m 755 "$new" "$INSTALL_DIR/$APP"

    # The unit is always rewritten, so fixes to it reach existing installations. A file
    # that differs (e.g. edited by hand) is kept as a backup; changes belong in a drop-in.
    local unit="$WORK_DIR/recipebook.service"
    write_unit "$unit"
    if [ -f "$UNIT_FILE" ] && ! cmp -s "$unit" "$UNIT_FILE"; then
        cp "$UNIT_FILE" "$UNIT_FILE.bak"
        info "Updated $UNIT_FILE (the previous one is in $UNIT_FILE.bak;"
        info "put your own settings in a drop-in: sudo systemctl edit recipebook)"
    elif [ ! -f "$UNIT_FILE" ]; then
        info "Creating $UNIT_FILE"
    fi
    install -m 644 "$unit" "$UNIT_FILE"
    systemctl daemon-reload
    systemctl enable recipebook.service >/dev/null 2>&1
    systemctl restart recipebook.service \
        || die "The service did not start. See: journalctl -u recipebook"

    local port
    port="$(sed -n 's/^PORT=//p' "$settings" | tail -n 1)"
    port="${port:-3000}"
    info "Waiting for the app to answer on port $port"
    local i
    for i in $(seq 1 20); do
        if curl -fsS -o /dev/null "http://127.0.0.1:$port/api/health" 2>/dev/null; then
            local address
            address="$(hostname -I 2>/dev/null | awk '{print $1}')"
            if [ -n "$current_version" ]; then
                info "Upgraded from $current_version to $new_version."
            else
                info "Installed version $new_version."
            fi
            info "Open http://${address:-localhost}:$port in a browser."
            if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
                warn "The ufw firewall is active. To allow other devices: sudo ufw allow $port/tcp"
            fi
            info "Log: journalctl -u recipebook -f"
            return
        fi
        sleep 1
    done
    die "The app did not answer on port $port. See: journalctl -u recipebook"
}

usage() {
    cat <<'EOF'
Installs, upgrades or removes the recipe book (https://github.com/lasuboy/recipebook).

  --version 1.1.0   install that release instead of the latest
  --file PATH       install an executable downloaded earlier (no internet needed)
  --port 8080       port for a new installation (default 8080)
  --uninstall       remove the service and the executable, keep the data
  --purge           with --uninstall, also delete the database and settings
EOF
}

main() {
    VERSION="" FILE="" PORT="" UNINSTALL=0 PURGE=0
    while [ $# -gt 0 ]; do
        case "$1" in
            --version) VERSION="${2:?--version needs a value}"; shift 2 ;;
            --file) FILE="${2:?--file needs a path}"; shift 2 ;;
            --port) PORT="${2:?--port needs a value}"; shift 2 ;;
            --uninstall) UNINSTALL=1; shift ;;
            --purge) PURGE=1; shift ;;
            -h | --help) usage; exit 0 ;;
            *) die "Unknown option: $1 (see --help)" ;;
        esac
    done
    if [ -n "$PORT" ] && ! [[ "$PORT" =~ ^[0-9]+$ && "$PORT" -ge 1 && "$PORT" -le 65535 ]]; then
        die "--port must be a number from 1 to 65535."
    fi

    check_system
    if [ "$UNINSTALL" = 1 ]; then
        uninstall
        return
    fi
    WORK_DIR="$(mktemp -d)"
    trap 'rm -rf "$WORK_DIR"' EXIT
    install_app
}

# Everything runs from main(), so a download cut short by "curl | bash" runs nothing.
main "$@"
