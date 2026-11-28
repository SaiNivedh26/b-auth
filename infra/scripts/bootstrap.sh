#!/usr/bin/env bash
# T1.2 One-time project setup (M2-M6, M9). Dry run by default; APPLY=1 to execute.
#   BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX   link this billing account if the project has none (M2)
#   BUDGET_EMAIL alerts go to the billing account's admins by default (M3)
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud

say "M2  Billing link"
if [[ "$(gcloud billing projects describe "$PROJECT" --format='value(billingEnabled)')" == "True" ]]; then
  echo "  billing already enabled"
elif [[ -n "${BILLING_ACCOUNT:-}" ]]; then
  run gcloud billing projects link "$PROJECT" --billing-account="$BILLING_ACCOUNT"
else
  echo "  billing is NOT enabled; set BILLING_ACCOUNT=<id> (gcloud billing accounts list) or link it in Console > Billing"
fi

say "M4  APIs"
run gcloud services enable --project "$PROJECT" \
  run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com firestore.googleapis.com \
  identitytoolkit.googleapis.com aiplatform.googleapis.com iamcredentials.googleapis.com billingbudgets.googleapis.com

say "M5  Artifact Registry repo ($REGION/$AR_REPO), keep only the 3 newest images (storage cost)"
if gcloud artifacts repositories describe "$AR_REPO" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1; then
  echo "  exists"
else
  run gcloud artifacts repositories create "$AR_REPO" --project "$PROJECT" --location "$REGION" \
    --repository-format=docker --description="B-Auth hosted service images"
fi
POLICY="$(mktemp)"
cat > "$POLICY" <<'JSON'
[{"name":"keep-3","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":3}},
 {"name":"delete-old","action":{"type":"Delete"},"condition":{"olderThan":"604800s"}}]
JSON
run gcloud artifacts repositories set-cleanup-policies "$AR_REPO" --project "$PROJECT" --location "$REGION" \
  --policy="$POLICY" --no-dry-run

say "M6  Service account $SA_EMAIL (Firestore + App Check token minting only)"
if gcloud iam service-accounts describe "$SA_EMAIL" --project "$PROJECT" >/dev/null 2>&1; then
  echo "  exists"
else
  run gcloud iam service-accounts create "$SA_NAME" --project "$PROJECT" --display-name="B-Auth hosted API"
fi
for ROLE in roles/datastore.user; do
  run gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA_EMAIL" --role="$ROLE" \
    --condition=None --quiet
done
# Server-side Firebase AI Logic: the service mints its own App Check tokens (never handed to the extension).
#   - a custom role with only firebaseappcheck.tokens.mint (the built-in App Check Admin role is much broader)
#   - Token Creator on ITSELF, so the Admin SDK can sign the custom token (no key file anywhere)
if ! gcloud iam roles describe bauthAppCheckMinter --project "$PROJECT" >/dev/null 2>&1; then
  run gcloud iam roles create bauthAppCheckMinter --project "$PROJECT" --title="B-Auth App Check minter" \
    --permissions=firebaseappcheck.tokens.mint --stage=GA --quiet
fi
run gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA_EMAIL" \
  --role="projects/$PROJECT/roles/bauthAppCheckMinter" --condition=None --quiet
run gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" --project "$PROJECT" \
  --member="serviceAccount:$SA_EMAIL" --role=roles/iam.serviceAccountTokenCreator --quiet

say "M9  Firestore TTL: inbox requests delete themselves after expiresAt"
run gcloud firestore fields ttls update expiresAt --collection-group=requests --enable-ttl --project "$PROJECT" --async

say "M3  Budget alerts at \$5 and \$20 (needs Billing Account Administrator; otherwise create them in Console > Billing > Budgets)"
BA="${BILLING_ACCOUNT:-$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)' | sed 's#billingAccounts/##')}"
if [[ -z "$BA" ]]; then
  echo "  skipped: no billing account yet"
elif gcloud billing budgets list --billing-account="$BA" --format="value(displayName)" 2>/dev/null | grep -qx "bauth-hybai"; then
  echo "  exists"
else
  run gcloud billing budgets create --billing-project "$PROJECT" --billing-account="$BA" --display-name="bauth-hybai" \
    --budget-amount="${BUDGET:-1700INR}" --filter-projects="projects/$PROJECT" \
    --threshold-rule=percent=0.25 --threshold-rule=percent=0.5 --threshold-rule=percent=1.0
fi

say "Done. Next: infra/scripts/firestore.sh (rules) and infra/scripts/deploy.sh"
