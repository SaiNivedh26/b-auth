#!/usr/bin/env bash
# T1.1 Read-only checks (M1, M2, M7): project access, your role, billing link, Firestore, APIs. Changes nothing.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud

say "Account";   gcloud config get-value account 2>/dev/null
say "Project";   gcloud projects describe "$PROJECT" --format="value(projectId,projectNumber,lifecycleState)"
say "Your roles"
gcloud projects get-iam-policy "$PROJECT" --flatten="bindings[].members" \
  --filter="bindings.members:user:$(gcloud config get-value account 2>/dev/null)" --format="value(bindings.role)"
say "Billing";   gcloud billing projects describe "$PROJECT" --format="value(billingEnabled,billingAccountName)"
say "Firestore"; gcloud firestore databases list --project "$PROJECT" --format="value(name,locationId,type)"
say "Enabled APIs used by the hosted service"
gcloud services list --enabled --project "$PROJECT" --format="value(config.name)" |
  grep -E '^(run|artifactregistry|cloudbuild|firestore|identitytoolkit|aiplatform|iamcredentials|billingbudgets)\.' || true
say "Cloud Run service"
gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format="value(status.url)" 2>/dev/null || echo "(not deployed yet)"
