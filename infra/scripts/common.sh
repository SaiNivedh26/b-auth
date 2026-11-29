#!/usr/bin/env bash
# Shared settings for the hosted deployment. Run these scripts from WSL (gcloud lives there), e.g.:
#   wsl -d <distro> -u <user> -e bash -ic 'cd /mnt/d/nano-chromer && infra/scripts/check.sh'
#
# Every script is a DRY RUN by default: it prints the commands that would create or change cloud resources.
# Set APPLY=1 to run them. The project is always passed explicitly (never the gcloud default project).
set -euo pipefail

PROJECT="${PROJECT:-bauth-hybai}"
REGION="${REGION:-us-central1}"
SERVICE="${SERVICE:-bauth-api}"
SA_NAME="${SA_NAME:-bauth-api}"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
AR_REPO="${AR_REPO:-bauth}"
APPLY="${APPLY:-0}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# run <command...>: print it; execute only when APPLY=1.
run() {
  printf '  $ %s\n' "$*"
  if [[ "$APPLY" == "1" ]]; then "$@"; fi
}

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing tool: $1" >&2; exit 1; }; }

if [[ "$APPLY" != "1" && -z "${READ_ONLY:-}" ]]; then  # read-only scripts set READ_ONLY=1
  echo "DRY RUN (nothing is changed). Re-run with APPLY=1 to execute. Project: $PROJECT, region: $REGION"
fi

# Public (not secret): OAuth client of type "Chrome Extension" in bauth-hybai, item ID apgoefkcmnggjfgkijbkohlahoeklkec (M12).
EXT_OAUTH_CLIENT_ID="317110995771-7bj7rqia3bvvleslp23pocjvu0m3m445.apps.googleusercontent.com"
