#!/usr/bin/env bash
# Sets every account's credit balance to CREDITS (default 5), whatever it is now. Dry run by default (lists what
# would change); APPLY=1 writes. Uses the Firestore REST API with your gcloud login; prints user IDs and balances
# only, never emails or tokens.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud
need python3
CREDITS="${CREDITS:-5}"
T="$(gcloud auth print-access-token)"
BASE="https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents"
say "Set credits to $CREDITS for every account in $PROJECT ${APPLY:+(APPLY=$APPLY)}"
T="$T" BASE="$BASE" CREDITS="$CREDITS" APPLY="${APPLY:-0}" PROJECT="$PROJECT" python3 - <<'PY'
import json, os, urllib.request
T, BASE, N, APPLY, PROJECT = os.environ["T"], os.environ["BASE"], int(os.environ["CREDITS"]), os.environ["APPLY"] == "1", os.environ["PROJECT"]
H = {"Authorization": f"Bearer {T}", "x-goog-user-project": PROJECT, "Content-Type": "application/json"}
def req(url, method="GET", body=None):
    r = urllib.request.Request(url, method=method, headers=H, data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(r, timeout=30) as f: return json.loads(f.read() or b"{}")
docs, page = [], ""
while True:
    d = req(f"{BASE}/users?pageSize=300&mask.fieldPaths=credits" + (f"&pageToken={page}" if page else ""))
    docs += d.get("documents", []); page = d.get("nextPageToken", "")
    if not page: break
changed = 0
for doc in docs:
    uid = doc["name"].rsplit("/", 1)[1]
    cur = int(doc.get("fields", {}).get("credits", {}).get("integerValue", 0))
    if cur == N: print(f"  {uid[:8]}…  {cur} (unchanged)"); continue
    print(f"  {uid[:8]}…  {cur} -> {N}")
    changed += 1
    if APPLY:
        req(f"{BASE}/users/{uid}?updateMask.fieldPaths=credits&currentDocument.exists=true", "PATCH", {"fields": {"credits": {"integerValue": str(N)}}})
print(f"{len(docs)} account(s), {changed} {'updated' if APPLY else 'would change (dry run; APPLY=1 to write)'}")
PY
