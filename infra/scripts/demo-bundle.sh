#!/usr/bin/env bash
# Demo download: build the hosted extension, scan it for secrets, zip it as bauth-demo.zip and publish it on
# Firebase Hosting (site "bauth-demo" -> https://bauth-demo.web.app, which downloads the zip; each download is counted).
# Dry run by default (builds, scans and zips, but does not publish); APPLY=1 publishes.
# node_modules are installed on Windows, so build there first (npm run build:hosted -w packages/extension) and run
# this from WSL with SKIP_BUILD=1.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need python3
need firebase
set -e

EXT="$REPO_ROOT/infra/extension"
OUT="$REPO_ROOT/infra/demo-download/public"

say "Build the hosted extension"
if [[ -z "${SKIP_BUILD:-}" ]]; then (cd "$REPO_ROOT" && npm run build:hosted -w packages/extension >/dev/null); fi
[[ -f "$EXT/manifest.json" ]] || { echo "no build in infra/extension" >&2; exit 1; }

say "Secret scan (fails the run on any finding)"
python3 "$REPO_ROOT/infra/scripts/scan-bundle.py" "$EXT" "$REPO_ROOT"

# The zip lives at /files/bauth-demo.zip; /bauth-demo.zip (the public link) goes through the API, which counts the
# download and redirects to the file (see infra/demo-download/firebase.json).
say "Zip -> infra/demo-download/public/files/bauth-demo.zip (files at the top level: manifest.json, icons/, assets/ ...)"
rm -f "$OUT/bauth-demo.zip"
mkdir -p "$OUT/files"
python3 - "$EXT" "$OUT/files/bauth-demo.zip" <<'PY'
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
    for d, _, fs in os.walk(src):
        for f in sorted(fs):
            p = os.path.join(d, f)
            z.write(p, os.path.relpath(p, src))  # no wrapper folder: extracting gives the extension files directly
print(f"  {os.path.getsize(dst) // 1024} KB")
PY

say "Firebase Hosting site bauth-demo"
if ! firebase hosting:sites:list --project "$PROJECT" 2>/dev/null | grep -q "bauth-demo "; then
  run firebase hosting:sites:create bauth-demo --project "$PROJECT" --non-interactive
fi
cd "$REPO_ROOT/infra/demo-download"
run firebase deploy --only hosting:bauth-demo --project "$PROJECT" --config firebase.json --non-interactive
[[ "$APPLY" == "1" ]] && echo "Download link: https://bauth-demo.web.app (or /bauth-demo.zip)"
