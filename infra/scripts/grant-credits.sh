#!/usr/bin/env bash
# Set (or add to) one account's cloud credits.
#   bash infra/scripts/grant-credits.sh someone@gmail.com 20     set the balance to 20
#   bash infra/scripts/grant-credits.sh someone@gmail.com +10    add 10 to the current balance
#   bash infra/scripts/grant-credits.sh <firebase-uid> 20        by user ID instead of email
# Writes immediately (this is an explicit one-account command); prints the balance before and after.
# Uses your gcloud login (Firestore REST). The new balance shows in the panel the next time it loads the account.
READ_ONLY=1 source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud
need python3
[[ $# -eq 2 ]] || { sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
T="$(gcloud auth print-access-token)" PROJECT="$PROJECT" WHO="$1" AMOUNT="$2" python3 - <<'PY'
import json, os, re, sys, urllib.request, urllib.error
T, PROJECT, WHO, AMOUNT = (os.environ[k] for k in ("T", "PROJECT", "WHO", "AMOUNT"))
if not re.fullmatch(r"\+?\d{1,6}", AMOUNT): sys.exit("amount must be a number like 20 or +10")
ROOT = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
H = {"Authorization": f"Bearer {T}", "x-goog-user-project": PROJECT, "Content-Type": "application/json"}
def call(url, method="GET", body=None):
    r = urllib.request.Request(url, method=method, headers=H, data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(r, timeout=30) as f: return json.loads(f.read() or b"{}")

if "@" in WHO:  # find the account by email
    q = {"structuredQuery": {"from": [{"collectionId": "users"}], "limit": 2,
         "where": {"fieldFilter": {"field": {"fieldPath": "email"}, "op": "EQUAL", "value": {"stringValue": WHO.strip().lower()}}}}}
    hits = [r["document"] for r in call(f"{ROOT}:runQuery", "POST", q) if "document" in r]
    if not hits:  # emails are stored as Google returns them; try the exact spelling too
        q["structuredQuery"]["where"]["fieldFilter"]["value"]["stringValue"] = WHO.strip()
        hits = [r["document"] for r in call(f"{ROOT}:runQuery", "POST", q) if "document" in r]
    if len(hits) != 1: sys.exit(f"no single account found for {WHO} ({len(hits)} matches); it must have signed in at least once")
    doc = hits[0]
else:
    try: doc = call(f"{ROOT}/users/{WHO}")
    except urllib.error.HTTPError as e: sys.exit(f"no account with user ID {WHO}" if e.code == 404 else f"Firestore error {e.code}")

uid = doc["name"].rsplit("/", 1)[1]
fields = doc.get("fields", {})
email = fields.get("email", {}).get("stringValue", "?")
before = int(fields.get("credits", {}).get("integerValue", 0))
after = before + int(AMOUNT[1:]) if AMOUNT.startswith("+") else int(AMOUNT)
call(f"{ROOT}/users/{uid}?updateMask.fieldPaths=credits&currentDocument.exists=true", "PATCH",
     {"fields": {"credits": {"integerValue": str(after)}}})
print(f"{email} ({uid[:8]}…): {before} -> {after} credits")
PY
