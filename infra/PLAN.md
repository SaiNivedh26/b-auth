# B-Auth hosted: deployment plan (agreed 2026-11-29)

Goal: install the extension, sign in with Google, copy one MCP URL into your agent, done. No local Python server, no
pairing code. Gemini (cloud) usage is credit-based and rate-limited per user. Lowest possible GCP cost.

## 1. What changes, what stays

| Stays the same | Changes |
|---|---|
| Pages are captured and cleaned **in the user's browser** (extractor, detectors, Gemini Nano, recipes). | The local Python MCP server is replaced by **one hosted service** (Cloud Run). |
| Gemini in the cloud only ever sees a verified layout skeleton. | Sign-in with **Google OAuth** (Firebase Auth) instead of a pairing code. |
| One code per tab, timer only, pathway reads, read lights. | Each user gets a **personal MCP URL + token**; agents connect over HTTPS (no script, no stdio). |
| | Recipe requests go through the hosted service, which **checks credits and rate limits** before calling Gemini. |

New privacy fact to state in the README: the *cleaned* text of a read now passes through our service on its way to the
agent (it was local before). Raw page content and secrets still never leave the browser.

## 2. Architecture

```
Agent (OpenCode, Claude Code...)                       Chrome extension (user's browser)
   | MCP over HTTPS, Bearer <user MCP token>              | signed in with Google (Firebase Auth)
   v                                                      | listens to its own Firestore inbox
Cloud Run "bauth-api" (scale to zero)  <---------------->  |
   - /mcp        MCP Streamable HTTP endpoint              v
   - /recipe     credit check + Gemini (layout only)    Firestore
   - /account    token create/rotate, profile            users/{uid}, tokens/{hash}, inbox/{uid}/requests/{id},
   |                                                      usage/{uid}/days/{yyyymmdd}, recipes/... (exists)
   v
Gemini (gemini-3.5-flash-lite / -flash) on Vertex AI, called server-side only with the service account (no API key)
```

How an agent read travels (no always-on server, nothing waits on an open socket we pay for):
1. Agent calls `bauth_read(code, purpose)` on `https://<service>/mcp` with its token.
2. Cloud Run looks up the token (hash) -> uid, checks the code, quota and rate limit, writes
   `inbox/{uid}/requests/{id}` = `{code, purpose}` (no page data), then waits for the answer (Firestore listener, max 120 s).
3. The extension's background worker is listening to `inbox/{uid}/requests`; it runs the existing `answerRead()` and
   writes the cleaned result to `.../requests/{id}/result`.
4. Cloud Run returns it to the agent and **deletes** the request and result docs (plus a Firestore TTL policy of
   10 min as a backstop), so cleaned text is never kept.

Why Firestore as the relay instead of a WebSocket to Cloud Run: an open WebSocket keeps a Cloud Run instance billed
for as long as the extension is connected (hours per user per day). With Firestore, Cloud Run is billed only during
an agent read, and the extension's listener costs document reads, which the free tier covers at this scale.

## 3. Components and where they live

```
infra/
  PLAN.md                 this file
  api/                    Cloud Run service (TypeScript, Node 22): MCP endpoint, /recipe, /account
    src/mcp.ts            MCP Streamable HTTP server (official TS SDK): bauth_read, bauth_list, bauth_status
    src/auth.ts           Firebase ID token check (extension) + MCP token check (agent, sha-256 lookup)
    src/credits.ts        credit ledger + rate limits (Firestore transactions)
    src/recipe.ts         re-verifies the skeleton with @bauth/pipeline, calls Gemini, stores recipe
    Dockerfile            distroless Node image
  firebase/
    firestore.rules       clients may read/write only their own inbox and profile; everything else server-only
    firestore.indexes.json
    firebase.json         Auth (Google provider), Firestore, TTL policy
    remoteconfig.template.json   (moved from /firebase) + credit and rate-limit knobs
  scripts/
    bootstrap.sh          one-time: enable APIs, create Firestore, service account (least privilege), budget alert
    deploy.sh             build + deploy Cloud Run, deploy rules/indexes, publish Remote Config
  .github/ (repo root)    deploy workflow on main (after the existing extension build), using Workload Identity
                          Federation (no service-account key in GitHub)
```

Hosted and self-hosted are **isolated**: everything hosted lives in `infra/` (service, rules, scripts) plus a hosted
build of the extension; the existing local mode (`mcp-server/`, current extension build) is not changed.

Extension changes (`packages/extension`): Google sign-in screen (chrome.identity + Firebase Auth), "Connect your
agent" screen (MCP URL, token, copy-paste config for OpenCode / Claude Code / Cursor, rotate token), Firestore inbox
listener in the background worker, recipe calls go to `/recipe` instead of calling Gemini from the browser, credits
shown on the Status tab. These ship as a separate hosted build (`npm run build:hosted`), so the local build stays exactly as it is.

## 4. Data model (Firestore)

| Path | Contents | Written by |
|---|---|---|
| `users/{uid}` | email, createdAt, plan, credits, tokenHash, disabled | server (client reads own) |
| `tokens/{sha256(token)}` | uid, createdAt, lastUsedAt | server only |
| `usage/{uid}/days/{yyyymmdd}` | reads, recipes, geminiTokens | server only |
| `inbox/{uid}/requests/{id}` | code, purpose, createdAt, ttl; `result` subdoc with cleaned text | server creates, client answers, server deletes |
| `sessions/{uid}/codes/{code}` | tab host/title, expiresAt, revoked (no page content) | client |
| `recipes/{host}/layouts/{fp}` | as today (layout-only) | server |

The MCP token is shown once, stored only as a SHA-256 hash, and can be rotated from the panel.

## 5. Credits and rate limits

- Every account gets **5 credits, once** (not monthly). Top-ups are out of scope for v1.
- **1 credit = 1 cloud Gemini call**, which happens when a page with a new layout (one that has no recipe yet) is
  processed. Re-visits, pages whose layout already has a recipe, and all on-device work (Nano) cost nothing.
  That is the point of the hybrid design: most work runs on the user's local model.
- Agent reads use no cloud Gemini, so they cost no credits; they are only rate-limited (30/min, 1,000/day).
- Recipe requests: 1 per 8 s per user, credit check and decrement in one Firestore transaction; out of credits ->
  the extension stays on-device only (it already works without recipes).
- Global safety net: a daily cap on all Gemini calls (Remote Config), and a Cloud Billing budget alert at $5 / $20.
- Paid top-ups (Stripe) are out of scope for v1; the ledger is built so they can be added.

## 6. Cost (why this is the cheapest option)

| Option | Monthly at small scale | Verdict |
|---|---|---|
| **Cloud Run, min instances 0** | $0 inside the free tier (2M requests, 180k vCPU-s); pennies beyond | **Chosen.** Pays only during reads and recipe calls. |
| Firebase Functions (2nd gen) | Same engine as Cloud Run | Fine too, but less control over timeouts/concurrency. |
| e2-micro VM | Free tier in 3 US regions, then about $7 | Always on, we patch it, single point of failure. |
| Cloud Run + WebSocket relay | Billed for every connected hour | Rejected: cost grows with idle users. |

Settings: **us-central1** (agreed; free tier region), 512 MiB, 1 vCPU, CPU only during requests, concurrency 80, max instances 3,
request timeout 130 s. Firestore in the same region (free tier: 50k reads, 20k writes, 20k deletes per day).
Gemini: flash-lite by default (cheapest), flash as fallback; recipes are cached per layout, so most pages cost nothing.
Expected: $0-3/month for the first ~100 active users, dominated by Gemini calls.

## 7. Security

- Extension: Firebase Auth ID tokens (Google sign-in); App Check stays optional (extensions cannot use reCAPTCHA).
- Agent: per-user MCP bearer token over HTTPS; rotate any time; rate-limited; tokens never logged.
- Cloud Run service account: Firestore + Gemini only (no Owner/Editor). No service-account key files anywhere;
  GitHub deploys via Workload Identity Federation.
- Server re-verifies every skeleton with the same `verifySkeleton` before calling Gemini (the browser is not trusted).
- Firestore rules: a user can read only their own profile, codes and inbox; cannot touch credits, tokens or usage.
- Connect-src in the extension: adds the Cloud Run URL and Firebase Auth/Firestore hosts only; the one-door test is
  updated so the browser can no longer call Gemini directly at all.

## 8. Phases

| Phase | Deliverable | Done when |
|---|---|---|
| 1. Foundation | `infra/` scaffold, bootstrap + deploy scripts, Firestore rules, budget alert | `deploy.sh` deploys a hello endpoint to Cloud Run in the project |
| 2. Accounts | Google sign-in in the extension, `users/{uid}`, MCP token create/rotate, Connect screen | a new Gmail user signs in and sees their MCP URL |
| 3. Relay | `/mcp` with bauth_read/list/status, Firestore inbox, extension listener, cleanup + TTL | OpenCode with only the URL + token reads a shared tab |
| 4. Credits | `/recipe` with skeleton re-verification, ledger, rate limits, daily cap, Status shows credits | recipes debit credits; out of credits falls back cleanly |
| 5. Ship | deploy workflow on main, README "Hosted" + "Self-host (local)" sections, privacy note | merge to main deploys; you verify end to end in Chrome |

## 9. Decisions (agreed)

| Topic | Decision |
|---|---|
| Hosting | Cloud Run, min instances 0, max 3 |
| Region | us-central1 (Cloud Run, Firestore, Artifact Registry) |
| Credits | 5 per account, one-time (was 20 until 2026-11-29); 1 credit per cloud recipe call; reads free (rate-limited only) |
| Self-hosted vs hosted | Isolated: hosted in `infra/` + a hosted extension build; local mode unchanged |
| Firebase project | existing `bauth-hybai` |
| Deploy tool | `gcloud` + `firebase` CLI (in WSL), used through `infra/scripts/*.sh`; every command that creates or changes cloud resources is shown and confirmed before it runs. Console-only steps are in section 10. |

### Project

Cloud Run must run in the **same** project as Firestore and Firebase Auth (`bauth-hybai`). The scripts pass
`--project bauth-hybai` explicitly on every command and never rely on the gcloud default project.

## 10. Automated vs manual: who does each step

Legend: **[CLI]** done by `infra/scripts/*.sh` with `gcloud` / `firebase` (shown and confirmed before anything is
created or changed). **[CONSOLE]** has to be clicked in a web console (no CLI/API for it, or the API is restricted).
**[YOU]** needs a decision, account or payment only you can provide.

| # | Step | How | Where / why |
|---|---|---|---|
| M1 | Confirm the deploy project is `bauth-hybai` and your gcloud account has Owner/Editor on it | [CLI] check, [YOU] decide | `gcloud projects describe bauth-hybai` |
| M2 | Billing account linked to `bauth-hybai` | [CLI] if you have Billing Account User, else [CONSOLE] | `gcloud billing projects link` / Console > Billing |
| M3 | Budget alerts ($5, $20) emailed to you | [CLI] needs Billing Account Administrator, else [CONSOLE] | `gcloud billing budgets create` / Console > Billing > Budgets |
| M4 | Enable APIs: Cloud Run, Artifact Registry, Cloud Build, Firestore, Identity Toolkit, Vertex AI, IAM Credentials | [CLI] | `gcloud services enable` |
| M5 | Artifact Registry repo in us-central1 | [CLI] | `gcloud artifacts repositories create` |
| M6 | Service account `bauth-api` with only `datastore.user` + `aiplatform.user` | [CLI] | `gcloud iam service-accounts create` + role bindings |
| M7 | Firestore database (already created, Native mode) | [CLI] check only | `gcloud firestore databases list` |
| M8 | Firestore rules + indexes | [CLI] | `firebase deploy --only firestore --project bauth-hybai` (needs `firebase login` once: [YOU]) |
| M9 | Firestore TTL on `inbox/*/requests` (`expiresAt`) | [CLI] | `gcloud firestore fields ttls update` |
| M10 | **OAuth consent screen**: app name, support email, logo, audience External, scopes `openid email profile`, test users while in Testing | **[CONSOLE]** | Console > Google Auth Platform > Branding / Audience. There is no general CLI for it. |
| M11 | **Publish the consent screen** (Testing to In production) so any Gmail account can sign in | **[CONSOLE]** | Same page. With only `openid email profile` (non-sensitive scopes) no Google app verification is needed; adding a logo can trigger a brand review (a few days). |
| M12 | **OAuth client ID of type "Chrome Extension"** for the extension ID `apgoefkcmnggjfgkijbkohlahoeklkec` | **[CONSOLE]** | Console > Google Auth Platform > Clients. gcloud cannot create this client type. The client ID goes into the hosted manifest (`oauth2.client_id`). |
| M13 | **Firebase Authentication**: Get started, enable the Google provider, add the Chrome-extension client ID to its allowed client IDs | **[CONSOLE]** (an Identity Toolkit API exists, but the one-time console flow is clearer and safer) | Firebase console > Authentication > Sign-in method > Google |
| M14 | Gemini on the server | [CLI] | Vertex AI with the service account: no API key to create, store or leak. Covered by M4 + M6. |
| M15 | Cloud Run deploy (min 0, max 3, us-central1) | [CLI] | `gcloud run deploy` via `infra/scripts/deploy.sh` |
| M16 | Remote Config (credit and daily-cap knobs) | [CLI] | existing `publish_remote_config.py`, against `bauth-hybai` |
| M17 | GitHub deploys: Workload Identity pool + provider + service-account binding | [CLI] | `gcloud iam workload-identity-pools ...` |
| M18 | GitHub repository variables (project, region, WIF provider, service-account email) | [CLI] with `gh variable set`, or [CONSOLE] GitHub > Settings > Variables | no secrets are needed |

Order: M1-M9 (scripted) -> M10, M12, M13 (console, about 15 minutes, with a click-by-click checklist in
`infra/CONSOLE_STEPS.md`) -> M14-M18 (scripted) -> M11 when going public.
No custom domains anywhere: the service uses the free `https://<service>-<hash>.us-central1.run.app` URL.

## 11. Tasks

Phase 1, Foundation
- [x] T1.1 [CLI] Verify access (M1, M2, M7): project, billing link, IAM role, Firestore exists. Read-only.
- [x] T1.2 [CLI] `infra/scripts/bootstrap.sh` (dry-run by default): APIs (M4), Artifact Registry (M5), service
      account (M6), budget alerts (M3; prints console steps instead if you lack billing admin).
- [x] T1.3 [CLI] `infra/api` skeleton (TypeScript, Dockerfile) with `/health`; `infra/scripts/deploy.sh` (Cloud Run,
      min 0, max 3, 512 MiB, CPU during requests only, timeout 130 s).
- [x] T1.4 [CLI] Firestore rules + indexes (M8) and TTL (M9). Needs `firebase login` once [YOU].
- Done when: `/health` answers from Cloud Run and the budget alert exists.

Phase 2, Accounts
- [x] T2.1 [CONSOLE] Consent screen (M10), Chrome-extension OAuth client (M12), Firebase Auth Google provider
      (M13), following `infra/CONSOLE_STEPS.md`; you paste the client ID back.
- [x] T2.2 [code] Extension (hosted build): Google sign-in screen, Firebase Auth session in the background worker.
- [x] T2.3 [code] `/account`: create profile with the starting credits (5) on first sign-in (transaction, idempotent); create/rotate MCP
      token (shown once, stored as SHA-256).
- [x] T2.4 [code] "Connect your agent" screen: MCP URL, token, copy-paste config for OpenCode / Claude Code / Cursor.
- Done when: a new Gmail account signs in and sees 20 credits and its MCP URL.
  Code for T2.2–T2.4 is in; build with `npm run build:hosted -w packages/extension` (-> `infra/extension/`, load it unpacked).
  Verified: a real Google account signed in and saw 20 credits.

Phase 3, Relay
- [x] T3.1 [code] `/mcp` (MCP Streamable HTTP): bauth_read / bauth_list / bauth_status, token auth, rate limits.
- [x] T3.2 [code] Firestore inbox: server writes request, waits for result (120 s), returns, deletes both.
- [x] T3.3 [code] Extension background worker: inbox listener -> existing answerRead() -> result doc; read lights unchanged.
- Done when: OpenCode, configured with only the URL and token, reads a shared tab end to end.
  Code for T3.1–T3.3 is in and deployed (revision 00005); 14 API tests pass. Verified: OpenCode read a shared Vercel tab through the run.app URL.

Phase 4, Credits
- Account isolation (decided 2026-11-29): processed pages, placeholders and recipes belong to one account. The extension
  wipes its local copies when another account signs in or on sign-out; hosted recipes are stored per user
  (`recipes/{uid}/...`), never shared across accounts.
- [x] T4.1 [code] `/recipe` (Gemini on Vertex AI, M14): Firebase ID token, re-verify skeleton with @bauth/pipeline, debit 1 credit in a transaction,
      call Gemini (flash-lite, then flash), store recipe; refund the credit if Gemini fails.
- [x] T4.2 [code] Extension: recipe queue calls `/recipe` instead of Gemini directly; out of credits -> on-device only,
      shown in the panel; Status tab shows credits left.
- [x] T4.3 [code]+[CLI] Global daily Gemini cap (Cloud Run setting GEMINI_DAILY_CAP instead of Remote Config, M16), checked in `/recipe`.
- Done when: a new layout spends 1 credit, a known layout spends 0, and the 21st call is refused cleanly.
  Code is in and deployed (revision 00006): /recipe, /recipe/get, /recipe/stale; recipes stored per user under
  `recipes/{uid}/layouts`; 23 API tests pass; Gemini is called through Firebase AI Logic (firebase/ai, Vertex AI backend) inside the service, with a server-minted App Check token (revision 00008, verified with a real page). Verified: a real page spent 1 credit and got its recipe (revision 00007). T4.3 uses a Cloud Run setting (GEMINI_DAILY_CAP, default 500) instead of Remote Config.

Phase 5, Ship
- [ ] T5.1 [CLI] Workload Identity Federation (M17) + repo variables (M18), then the GitHub deploy workflow.
- [ ] T5.2 [code] README: "Hosted" quick start, privacy note (cleaned text passes through the service), cost notes.
- [ ] T5.3 [CONSOLE]+[YOU] Publish the consent screen (M11); then you verify end to end in Chrome with a fresh Gmail account.

