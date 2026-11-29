#!/usr/bin/env bash
# B-Auth hosted stats, read-only: downloads, sign-ups, active users, reads and cloud recipes.
#   bash infra/scripts/stats.sh            summary + sign-up list
#   bash infra/scripts/stats.sh --brief    summary only (no emails)
# "Today" is the India day (Asia/Kolkata), the same day boundary the API uses for download counts.
# Uses your gcloud login (Firestore REST); nothing is written. Output stays in your terminal.
READ_ONLY=1 source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
need gcloud
need python3
T="$(gcloud auth print-access-token)" PROJECT="$PROJECT" BRIEF="${1:-}" python3 - <<'PY'
import json, os, urllib.request
from datetime import datetime, timedelta, timezone

T, PROJECT, BRIEF = os.environ["T"], os.environ["PROJECT"], os.environ["BRIEF"] == "--brief"
BASE = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"
H = {"Authorization": f"Bearer {T}", "x-goog-user-project": PROJECT}
IST = timezone(timedelta(hours=5, minutes=30))
now = datetime.now(IST)
start_ms = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)
ist_day = now.strftime("%Y%m%d")
utc_day = datetime.now(timezone.utc).strftime("%Y%m%d")
now_ms = int(now.timestamp() * 1000)

def get(path):
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{BASE}/{path}", headers=H), timeout=30) as f:
            return json.loads(f.read())
    except urllib.error.HTTPError as e:
        if e.code == 404: return {}
        raise

def val(v):
    if v is None: return None
    for k in ("integerValue", "doubleValue", "stringValue", "booleanValue", "timestampValue"):
        if k in v: return int(v[k]) if k == "integerValue" else v[k]
    return None

def docs(path, mask=()):
    out, page = [], ""
    q = "&".join(f"mask.fieldPaths={m}" for m in mask)
    while True:
        d = get(f"{path}?pageSize=300&{q}" + (f"&pageToken={page}" if page else ""))
        out += d.get("documents", []); page = d.get("nextPageToken", "")
        if not page: return out

f = lambda d, k: val(d.get("fields", {}).get(k))
uid_of = lambda d: d["name"].rsplit("/", 1)[1]

downloads = f(get("stats/downloads"), "total") or 0
downloads_today = f(get(f"stats/downloads/days/{ist_day}"), "count") or 0
users = docs("users", ("email", "createdAt", "credits", "tokenHash", "welcomed"))
signups_today = [u for u in users if (f(u, "createdAt") or 0) >= start_ms]
presence = {uid_of(p): p for p in docs("presence")}
active_today = [uid for uid, p in presence.items() if (f(p, "seenAt") or 0) >= start_ms]
online_now = [uid for uid, p in presence.items() if now_ms - (f(p, "seenAt") or 0) <= 6 * 60_000]
with_token = sum(1 for u in users if f(u, "tokenHash"))
credits_left = sum(f(u, "credits") or 0 for u in users)
reads_today = sum(f(get(f"usage/{uid_of(u)}/days/{utc_day}"), "reads") or 0 for u in users)
recipes_today = f(get(f"usage/_global/days/{utc_day}"), "gemini") or 0
live_codes = 0
for u in users:
    live_codes += sum(1 for c in docs(f"sessions/{uid_of(u)}/codes", ("expiresAt", "revoked"))
                      if (f(c, "expiresAt") or 0) > now_ms and not f(c, "revoked"))

B, D = "\033[1m", "\033[0m"
print(f"{B}B-Auth stats{D}  ({now:%d %b %Y %H:%M} IST, project {PROJECT})\n")
rows = [
    ("Downloads", downloads, downloads_today),
    ("Sign-ups", len(users), len(signups_today)),
    ("Active users (extension seen)", len(presence), len(active_today)),
    ("Agent reads", None, reads_today),
    ("Cloud recipes (Gemini calls)", None, recipes_today),
]
print(f"  {'':32}{'total':>8}{'today':>8}")
for name, total, today in rows:
    print(f"  {name:32}{('-' if total is None else total):>8}{today:>8}")
print(f"\n  Online right now: {len(online_now)}   Live share codes: {live_codes}   "
      f"Accounts with an MCP token: {with_token}   Credits left (all accounts): {credits_left}")
print("  (reads and recipes are counted per UTC day; everything else per India day)")

if not BRIEF and users:
    print(f"\n{B}Sign-ups{D} (newest first)")
    print(f"  {'joined (IST)':18}{'credits':>8}  {'token':6}{'today':6}  email")
    for u in sorted(users, key=lambda u: f(u, "createdAt") or 0, reverse=True):
        ts = f(u, "createdAt")
        joined = datetime.fromtimestamp(ts / 1000, IST).strftime("%d %b %Y %H:%M") if ts else "?"
        seen = "yes" if uid_of(u) in active_today else ""
        print(f"  {joined:18}{(f(u, 'credits') or 0):>8}  {('yes' if f(u, 'tokenHash') else ''):6}{seen:6}  {f(u, 'email') or '?'}")
PY
