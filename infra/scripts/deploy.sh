#!/usr/bin/env bash
# T1.3 Build and deploy the hosted service to Cloud Run (M15). Dry run by default; APPLY=1 to execute.
#
# Only a staging folder is uploaded to Cloud Build: the bundled server.js, its package.json and the Dockerfile.
# The repository itself (with cred.json, .env, firebase.config.ts...) is never uploaded.
#
# Build first (on Windows or WSL, wherever node works):  npm run build -w infra/api
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud

DIST="$REPO_ROOT/infra/api/dist"
[[ -f "$DIST/server.js" ]] || { echo "infra/api/dist/server.js is missing: run 'npm run build -w infra/api' first" >&2; exit 1; }

# Public Firebase web config (identifiers, not secrets) for server-side Firebase AI Logic: read from the git-ignored
# extension config, or from the environment (CI).
CFG="$REPO_ROOT/packages/extension/src/firebase.config.ts"
pick() { grep -o "$1: \"[^\"]*\"" "$CFG" 2>/dev/null | cut -d'"' -f2; }
BAUTH_APP_ID="${BAUTH_APP_ID:-$(pick appId)}"
BAUTH_WEB_API_KEY="${BAUTH_WEB_API_KEY:-$(pick apiKey)}"
[[ -n "$BAUTH_APP_ID" && -n "$BAUTH_WEB_API_KEY" ]] || { echo "Firebase web config missing (packages/extension/src/firebase.config.ts, or BAUTH_APP_ID / BAUTH_WEB_API_KEY)" >&2; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp "$DIST/server.js" "$DIST/package.json" "$REPO_ROOT/infra/api/Dockerfile" "$STAGE/"
say "Staged for upload ($(du -sh "$STAGE" | cut -f1)):"; ls -1 "$STAGE" | sed 's/^/  /'

say "M15 Cloud Run: scale to zero, CPU only during requests, small and capped"
run gcloud run deploy "$SERVICE" \
  --project "$PROJECT" --region "$REGION" \
  --source "$STAGE" \
  --service-account "$SA_EMAIL" \
  --allow-unauthenticated \
  --min-instances 0 --max-instances 3 \
  --cpu 1 --memory 512Mi --cpu-throttling \
  --concurrency 80 --timeout 130 \
  --set-env-vars "BAUTH_PROJECT=$PROJECT,BAUTH_APP_ID=$BAUTH_APP_ID,BAUTH_WEB_API_KEY=$BAUTH_WEB_API_KEY" \
  --quiet

if [[ "$APPLY" == "1" ]]; then
  URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')"
  say "Deployed: $URL"
  curl -fsS "$URL/health" && echo
fi
