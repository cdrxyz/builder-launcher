#!/usr/bin/env bash
set -euo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
UPDATE_SCRIPT="$ROOT/bin/update"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ORIGIN="$TMP/origin"
HOME_DIR="$TMP/home"
STATE_DIR="$HOME_DIR/.local/state/builder-launcher-update"
DATA_DIR="$HOME_DIR/.local/share"
CONFIG_DIR="$HOME_DIR/.config"
BIN_DIR="$HOME_DIR/.local/bin"
BUILD_LOG="$TMP/build-count.log"

mkdir -p "$ORIGIN/omarchy/bin" "$ORIGIN/omarchy/bar/i18n" "$ORIGIN/omarchy/pkgbuild" "$HOME_DIR"

# Seed a minimal mock git repository matching builder-launcher's omarchy/ layout.
git -C "$ORIGIN" init -q -b master
git -C "$ORIGIN" config user.email "test@example.com"
git -C "$ORIGIN" config user.name "Test"

cat > "$ORIGIN/README.md" <<'EOF'
# Test repo
EOF

cat > "$ORIGIN/omarchy/bin/build" <<EOF
#!/usr/bin/env bash
set -euo pipefail
ROOT="\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)"
echo "build" >> "$BUILD_LOG"
mkdir -p "\$ROOT/build"
cat > "\$ROOT/build/builder-launcher" <<'BIN'
#!/usr/bin/env bash
echo "builder-launcher 0.1.0-v1"
BIN
chmod +x "\$ROOT/build/builder-launcher"
EOF
chmod +x "$ORIGIN/omarchy/bin/build"

cp "$UPDATE_SCRIPT" "$ORIGIN/omarchy/bin/update"
chmod +x "$ORIGIN/omarchy/bin/update"

printf '#!/bin/sh\nexec builder-launcher "$@"\n' > "$ORIGIN/omarchy/bar/desk"
chmod +x "$ORIGIN/omarchy/bar/desk"
printf '// DeskBar v1\n' > "$ORIGIN/omarchy/bar/DeskBar.qml"
printf '{"bar.open":"Open"}\n' > "$ORIGIN/omarchy/bar/i18n/en.json"
printf '[Desktop Entry]\nName=Builder Launcher\nExec=builder-launcher\n' > "$ORIGIN/omarchy/pkgbuild/builder-launcher.desktop"
printf '<svg/>\n' > "$ORIGIN/omarchy/pkgbuild/builder-launcher.svg"

git -C "$ORIGIN" add .
git -C "$ORIGIN" commit -q -m "initial"

run_updater() {
  HOME="$HOME_DIR" \
  XDG_STATE_HOME="$HOME_DIR/.local/state" \
  XDG_DATA_HOME="$DATA_DIR" \
  XDG_CONFIG_HOME="$CONFIG_DIR" \
  BUILDER_LAUNCHER_REPO="file://$ORIGIN" \
  BUILDER_LAUNCHER_BRANCH="master" \
  BUILDER_LAUNCHER_SKIP_SYSTEMCTL=1 \
  BUILDER_LAUNCHER_SKIP_HYPRCTL=1 \
  BUILDER_LAUNCHER_SKIP_NOTIFY=1 \
  "$UPDATE_SCRIPT" "$@"
}

assert_eq() {
  local expected="$1"
  local actual="$2"
  local label="$3"
  if [ "$expected" != "$actual" ]; then
    echo "FAIL ($label): expected '$expected', got '$actual'" >&2
    exit 1
  fi
}

# 1. Initial clone, build, and install
BUILDER_LAUNCHER_TEST_RUNNING=0 run_updater
assert_eq "builder-launcher 0.1.0-v1" "$("$BIN_DIR/builder-launcher" --version)" "initial binary version"
assert_eq "1" "$(wc -l < "$BUILD_LOG" | tr -d ' ')" "initial build count"
test -x "$BIN_DIR/builder-launcher-update"
test -x "$DATA_DIR/builder-launcher/bar/desk"
test -f "$DATA_DIR/builder-launcher/bar/DeskBar.qml"
test -f "$DATA_DIR/builder-launcher/bar/i18n/en.json"
test -f "$DATA_DIR/applications/builder-launcher.desktop"
test -f "$DATA_DIR/icons/hicolor/scalable/apps/builder-launcher.svg"

# 2. Commit outside omarchy/ must skip rebuild
echo "unrelated change" >> "$ORIGIN/README.md"
git -C "$ORIGIN" add README.md
git -C "$ORIGIN" commit -q -m "docs only"
BUILDER_LAUNCHER_TEST_RUNNING=0 run_updater
assert_eq "1" "$(wc -l < "$BUILD_LOG" | tr -d ' ')" "skip rebuild when omarchy/ unchanged"

# 3. Commit inside omarchy/ triggers rebuild; busy bar.json defers restart
cat > "$ORIGIN/omarchy/bin/build" <<EOF
#!/usr/bin/env bash
set -euo pipefail
ROOT="\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)"
echo "build" >> "$BUILD_LOG"
mkdir -p "\$ROOT/build"
cat > "\$ROOT/build/builder-launcher" <<'BIN'
#!/usr/bin/env bash
echo "builder-launcher 0.1.0-v2"
BIN
chmod +x "\$ROOT/build/builder-launcher"
EOF
chmod +x "$ORIGIN/omarchy/bin/build"
git -C "$ORIGIN" add omarchy/bin/build
git -C "$ORIGIN" commit -q -m "bump to v2"

mkdir -p "$DATA_DIR/cdr/builder-launcher"
printf '{"media":{"title":"Episode","playing":true}}\n' > "$DATA_DIR/cdr/builder-launcher/bar.json"
BUILDER_LAUNCHER_TEST_RUNNING=1 run_updater
assert_eq "builder-launcher 0.1.0-v2" "$("$BIN_DIR/builder-launcher" --version)" "updated binary version"
assert_eq "2" "$(wc -l < "$BUILD_LOG" | tr -d ' ')" "second build count"
test -f "$STATE_DIR/restart-pending"
test ! -f "$STATE_DIR/last-restart"

# 4. Subsequent run when idle completes deferred restart without rebuilding
printf '{"media":{"title":"Episode","playing":false}}\n' > "$DATA_DIR/cdr/builder-launcher/bar.json"
BUILDER_LAUNCHER_TEST_RUNNING=1 run_updater
assert_eq "2" "$(wc -l < "$BUILD_LOG" | tr -d ' ')" "no extra build when draining deferred restart"
test ! -f "$STATE_DIR/restart-pending"
test -f "$STATE_DIR/last-restart"

# 5. Broken binary fails smoke check and preserves previous working binary
cat > "$ORIGIN/omarchy/bin/build" <<EOF
#!/usr/bin/env bash
set -euo pipefail
ROOT="\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)"
echo "build" >> "$BUILD_LOG"
mkdir -p "\$ROOT/build"
cat > "\$ROOT/build/builder-launcher" <<'BIN'
#!/usr/bin/env bash
exit 1
BIN
chmod +x "\$ROOT/build/builder-launcher"
EOF
chmod +x "$ORIGIN/omarchy/bin/build"
git -C "$ORIGIN" add omarchy/bin/build
git -C "$ORIGIN" commit -q -m "broken build"

if BUILDER_LAUNCHER_TEST_RUNNING=0 run_updater; then
  echo "FAIL: broken binary should have caused non-zero exit" >&2
  exit 1
fi
assert_eq "builder-launcher 0.1.0-v2" "$("$BIN_DIR/builder-launcher" --version)" "working binary preserved on failed smoke check"

# 6. --enable, --status, --disable manage systemd user unit files
run_updater --enable
test -f "$CONFIG_DIR/systemd/user/builder-launcher-update.service"
test -f "$CONFIG_DIR/systemd/user/builder-launcher-update.timer"
grep -q "OnCalendar=daily" "$CONFIG_DIR/systemd/user/builder-launcher-update.timer"
grep -q "KillMode=process" "$CONFIG_DIR/systemd/user/builder-launcher-update.service"
run_updater --status | grep -q "Installed:"
run_updater --disable
test ! -f "$CONFIG_DIR/systemd/user/builder-launcher-update.service"
test ! -f "$CONFIG_DIR/systemd/user/builder-launcher-update.timer"

# 7. --force --no-restart + --restart-only --restart-now --show (used by /update)
cat > "$ORIGIN/omarchy/bin/build" <<EOF
#!/usr/bin/env bash
set -euo pipefail
ROOT="\$(CDPATH= cd -- "\$(dirname -- "\$0")/.." && pwd)"
echo "build" >> "$BUILD_LOG"
mkdir -p "\$ROOT/build"
cat > "\$ROOT/build/builder-launcher" <<'BIN'
#!/usr/bin/env bash
echo "builder-launcher 0.1.0-v3"
BIN
chmod +x "\$ROOT/build/builder-launcher"
EOF
chmod +x "$ORIGIN/omarchy/bin/build"
git -C "$ORIGIN" add omarchy/bin/build
git -C "$ORIGIN" commit -q -m "restore v3"

rm -f "$STATE_DIR/last-restart"
printf '{"media":{"title":"Episode","playing":true}}\n' > "$DATA_DIR/cdr/builder-launcher/bar.json"
BUILDER_LAUNCHER_TEST_RUNNING=1 run_updater --force --no-restart
assert_eq "builder-launcher 0.1.0-v3" "$("$BIN_DIR/builder-launcher" --version)" "force --no-restart binary version"
test ! -f "$STATE_DIR/last-restart"

BEFORE_RESTART_BUILDS="$(wc -l < "$BUILD_LOG" | tr -d ' ')"
BUILDER_LAUNCHER_TEST_RUNNING=1 run_updater --restart-only --restart-now --show
assert_eq "$BEFORE_RESTART_BUILDS" "$(wc -l < "$BUILD_LOG" | tr -d ' ')" "--restart-only does not rebuild"
assert_eq "test-restarted-show" "$(cat "$STATE_DIR/last-restart")" "--restart-now --show restarts even while busy"

echo "PASS: omarchy/bin/update tests (7/7)"
