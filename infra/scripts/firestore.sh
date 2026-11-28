#!/usr/bin/env bash
# T1.4 Deploy Firestore rules + indexes (M8). Dry run by default; APPLY=1 to execute.
# Needs the Firebase CLI logged in once:  firebase login
# This REPLACES the project's current rules (deny-all) with infra/firebase/firestore.rules.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need firebase

cd "$REPO_ROOT/infra/firebase"
say "M8  Firestore rules + indexes -> $PROJECT"
run firebase deploy --only firestore:rules,firestore:indexes --project "$PROJECT" --config firebase.json --non-interactive
