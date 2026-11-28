#!/usr/bin/env sh
# Captures the hosted side-panel screens for the demo page from the dev-only mock (fake demo account and token).
#   1. npx vite --port 5180   (in packages/extension)
#   2. sh infra/demo-site/shots.sh
# Headless Chrome with a throwaway profile; writes infra/demo-site/img/panel-*.png.
cd "$(dirname "$0")" || exit 1
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
BASE="http://localhost:5180/sidepanel.html?mock=1"
TMP="$(mktemp -d)"
mkdir -p img
win() { cygpath -w "$1" 2>/dev/null || echo "$1"; }
shot() { # name query virtual-time-ms height
  "$CHROME" --headless=new --user-data-dir="$(win "$TMP")" --no-first-run --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=2 --virtual-time-budget="$3" --window-size="500,$4" \
    --screenshot="$(win "$PWD/img/panel-$1.png")" "$BASE$2" >/dev/null 2>&1
  echo "img/panel-$1.png"
}
shot signin   "&hosted=1&signin=1"               1500  820
shot access   "&hosted=1"                        3000 1300
shot reading  "&hosted=1&read=reading"           3500  760
shot receipt  "&hosted=1&tab=receipt&open=k1"    7000 1300
shot secrets  "&hosted=1&tab=secrets"            3000  800
shot status   "&hosted=1&tab=status"             3000  820
shot connect  "&hosted=1&tab=connect&token=1"    3000 1230
rm -rf "$TMP"
