# Secret scan for the demo bundle. Prints counts and file names only, never matched values.
#  1. known secret shapes (private keys, service-account JSON, OAuth client secrets, MCP tokens, refresh tokens...)
#  2. every value from the repo's .env and cred.json / service-account files must not appear anywhere in the bundle
#  3. lists the public identifiers that ARE expected (Firebase web config, OAuth client ID, API URL)
import json, os, re, sys

root, repo = sys.argv[1], sys.argv[2]
files = {}
for d, _, fs in os.walk(root):
    for f in fs:
        p = os.path.join(d, f)
        files[os.path.relpath(p, root)] = open(p, "rb").read()

patterns = {
    "private key block": rb"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "service account json": rb'"type"\s*:\s*"service_account"',
    "private_key field": rb'"private_key(_id)?"\s*:',
    "OAuth client secret": rb"GOCSPX-[A-Za-z0-9_-]{10,}|client_secret",
    "B-Auth MCP token": rb"bauth_[A-Za-z0-9_-]{43}",
    "Google refresh token": rb"1//0[A-Za-z0-9_-]{20,}",
    "Google OAuth access token": rb"ya29\.[A-Za-z0-9_-]{20,}",
    "App Check debug token": rb"FIREBASE_APPCHECK_DEBUG_TOKEN\s*=\s*[\"'][0-9a-f-]{36}",
    "Stripe/GitHub style keys": rb"sk_live_[0-9a-zA-Z]{10,}|ghp_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,}",
    ".env reference": rb"FIREBASE_SERVICE_ACCOUNT_KEY|BAUTH_EXTENSION_ID=",
}
bad = 0
for name, rx in patterns.items():
    hits = [f for f, b in files.items() if re.search(rx, b)]
    print(f"{'FAIL' if hits else 'ok  '}  {name}: {len(hits)} file(s) {hits[:3] if hits else ''}")
    bad += len(hits)

secrets = []
envp = os.path.join(repo, ".env")
if os.path.exists(envp):
    for line in open(envp, encoding="utf8"):
        m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$", line)
        if m and len(m.group(2).strip("'\"")) >= 8:
            secrets.append((f".env:{m.group(1)}", m.group(2).strip("'\"")))
for cand in ["cred.json", "mcp-server/cred.json"]:
    p = os.path.join(repo, cand)
    if os.path.exists(p):
        j = json.load(open(p, encoding="utf8"))
        for k in ("private_key", "private_key_id", "client_id", "client_email"):
            if isinstance(j.get(k), str) and len(j[k]) >= 8:
                secrets.append((f"{cand}:{k}", j[k]))
for label, val in secrets:
    v = val.encode()
    core = v.split(b"\\n")[1] if b"PRIVATE KEY" in v and b"\\n" in v else v  # a line of the key body
    hits = [f for f, b in files.items() if core in b]
    print(f"{'FAIL' if hits else 'ok  '}  value of {label} not in bundle" + (f" (found in {hits[:3]})" if hits else ""))
    bad += len(hits)
print(f"checked {len(secrets)} local secret value(s) against {len(files)} file(s)")

m = json.loads(files["manifest.json"])
print("public identifiers (expected):")
print("  oauth2.client_id:", m.get("oauth2", {}).get("client_id"))
print("  host_permissions:", m.get("host_permissions"))
apikeys = sorted({k.decode() for b in files.values() for k in re.findall(rb"AIza[0-9A-Za-z_-]{35}", b)})
print(f"  Firebase web API key(s): {len(apikeys)} (public by design; App Check enforced on AI Logic)")
print("RESULT:", "CLEAN" if bad == 0 else f"{bad} PROBLEM(S)")
sys.exit(1 if bad else 0)
