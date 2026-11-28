# Contributing to B-Auth

Thanks for helping. B-Auth lets a coding agent read signed-in browser pages with personal data and secrets removed first, so the most important thing about any contribution is that it never weakens that guarantee. This guide explains how to set up, what to check, and how to send a change.

## Ground rules

These are enforced by code and tests; a change that breaks one will not be merged.

1. **The cloud never sees page values.** Gemini in the cloud may only receive a `VerifiedSkeleton` (layout only), through `packages/extension/src/cloud-door.ts`. Do not add another cloud call, host or model path. `packages/pipeline/test/one-door.test.ts` fails if you do.
2. **On-device judging fails closed.** If Gemini Nano is unavailable, a page is not processed. Never add a cloud fallback for page text.
3. **Models can only add protection.** Recipes and Nano may redact more; nothing may reveal a value that code already replaced.
4. **Secrets never leave the machine.** Never commit `.env`, `cred.json`, service-account keys, `packages/extension/src/firebase.config.ts` or `mcp-server/PAIRING_CODE.txt` (all are git-ignored; keep it that way). Never print or log a key.
5. **No real personal data in tests, fixtures, screenshots or issues.** Use the demo dashboard (`apps/demo-dashboard`) or the mock side panel (`?mock=1`), which use made-up data.

## Set up

Requirements: Node.js 20+, Python 3.11+, Chrome 138+ with Gemini Nano (for manual testing). See the README's **Setup** section for the full walkthrough.

```powershell
npm install
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e "mcp-server[dev]"
```

Project layout:

| Folder | What it is |
|---|---|
| `packages/extension` | Chrome extension (MV3): background worker, offscreen document (Nano + cloud door), side panel UI |
| `packages/pipeline` | Extraction, detectors, skeleton and egress guard, recipes, orchestration (most tests live here) |
| `packages/shared` | Types shared by the extension and the server protocol |
| `mcp-server` | Local MCP server (Python): pairing, read requests, App Check, policy, recipe store |
| `apps/demo-dashboard` | Demo app with seeded fake data, used for tests and screenshots |
| `docs/diagrams` | Source of the README diagram |

## Before you open a pull request

Run all of these; CI runs the first and the build on every push to `main`.

```powershell
npm test -w packages/pipeline
```

```powershell
.venv\Scripts\python.exe -m pytest mcp-server/tests -q
```

```powershell
npm run typecheck -w packages/extension
```

```powershell
npm run build -w packages/extension
```

Then check the change by hand. Unit tests are not proof that a feature works:

- **Extension changes:** reload the built extension (`packages/extension/dist`) in `chrome://extensions`, pair, share a tab and run a read from your agent.
- **Side panel UI:** `npm run dev -w packages/extension`, then open `http://localhost:5180/sidepanel.html?mock=1` (add `&pair=1`, `&read=waiting`, `&read=reading`, `&tab=receipt&open=k1` to see other states).
- **README screenshots:** with the dev server running, `sh packages/extension/scripts/screenshots.sh` re-captures them. The diagram is re-rendered with `docs/diagrams/render.sh`.

## Changes that need extra care

- **Anything that can reach the cloud** (skeleton building, the egress guard, the site vocabulary, the cloud door, recipe parsing): add a test showing no page value can get through, such as a canary test in `packages/pipeline/test/egress.test.ts`.
- **Detectors and redaction:** add both a case that must be caught and a look-alike that must not (see `detect-precision.test.ts`).
- **The local server protocol:** keep pairing and origin checks; add a test in `mcp-server/tests`.
- **New dependencies:** keep them few and well maintained, and explain why in the pull request.

## Sending a change

1. Open an issue first for anything larger than a small fix, so the approach can be agreed before you build it.
2. Branch from `main` and keep each pull request to one change.
3. Write commit messages that say what changed and why, in plain language.
4. In the pull request, describe what you changed, how you tested it (including the manual check), and anything you could not verify.
5. Update the README when behaviour or setup changes.

## Reporting a security problem

If you find a way for page content, a secret or personal data to leave the machine, or to reach the agent unprotected, please do not open a public issue. Contact the maintainers privately through GitHub (see **Developers** in the README) with the steps to reproduce.

## License

B-Auth is licensed under the [Apache License 2.0](LICENSE). By contributing, you agree that your contributions are licensed under the same license.
