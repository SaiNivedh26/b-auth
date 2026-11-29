/**
 * Background service worker: the B-Auth runtime. Sharing keeps working while the side panel is closed.
 *
 *   - sessions, tab watching, capture and queues (sessions.ts)
 *   - the paired connection to the local server, reconnected with the last pairing code
 *   - Gemini Nano and the cloud door run in the offscreen document (they need a page context)
 *   - the side panel is a view: it connects over a port, gets state, and sends commands
 *
 * Event listeners are registered at the top level, so a tab change also wakes a stopped worker; `ready` makes them
 * wait until the saved sessions are restored.
 */
import { NanoUnavailable, type VerifiedSkeleton } from "@bauth/pipeline";
import { bridge } from "./bridge";
import * as S from "./sessions";
import * as store from "./recipes";
import { HOSTED, type AccountView } from "./hosted";
import * as Acct from "./account";
import { setHostedRecipes } from "./recipe-remote";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

// ---------- offscreen document (Nano + cloud door) ----------
let creating: Promise<void> | null = null;
async function ensureOffscreen() {
  const has = await (chrome.runtime as any).getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }).then((c: unknown[]) => c.length > 0).catch(() => false);
  if (has) return;
  creating ??= chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: "Runs the on-device language model (Gemini Nano) that cleans shared pages, and the layout-only recipe request.",
  }).catch((e) => { if (!/single offscreen/i.test(String(e?.message))) throw e; }).finally(() => { creating = null; });
  await creating;
}
async function offscreen<T>(type: string, data: Record<string, unknown> = {}): Promise<T> {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: "offscreen", type, ...data });
  if (!r?.ok) {
    if (r?.code === "NANO_UNAVAILABLE" || /nano|on-device/i.test(String(r?.error))) throw new NanoUnavailable(r?.error ?? "Gemini Nano unavailable");
    throw new Error(r?.error ?? "offscreen document did not answer");
  }
  return r.r as T;
}

// ---------- status shown in the panel ----------
type NanoState = "ready" | "downloadable" | "downloading" | "unavailable";
const status = {
  paired: false,
  pairingSaved: false,
  pairError: "",
  nano: { state: "unavailable" as NanoState, quota: undefined as number | undefined },
  warm: "",
  live: "",
  // Hosted mode only (infra/): the Google-signed-in B-Auth account. Never holds the MCP token.
  hosted: HOSTED,
  account: null as AccountView | null,
  accountBusy: false,
  accountError: "",
};
let liveTimer: ReturnType<typeof setTimeout> | undefined;
function log(m: string) {
  console.log("[bauth]", m);
  status.live = m;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { status.live = ""; push(); }, 4000);
  push();
}

async function probe() {
  try { status.nano = await offscreen("probe"); } catch { status.nano = { state: "unavailable", quota: undefined }; }
  push();
  if (status.nano.state === "ready" && status.paired && !status.warm) {
    status.warm = "warming…"; push();
    offscreen<{ ms: number }>("warm").then((r) => { status.warm = `warm (${(r.ms / 1000).toFixed(1)}s)`; push(); })
      .catch((e) => { status.warm = `warm-up failed: ${e?.message ?? e}`; push(); });
  }
}

S.configure({
  nano: (prompt, schema) => offscreen<{ text: string }>("nano", { prompt, schema }).then((r) => r.text),
  quota: () => status.nano.quota ?? 9000,
  log,
  // Hosted: the B-Auth service builds recipes (1 credit each, refunded on failure). Self-hosted: the offscreen door.
  requestRecipe: HOSTED ? hostedRecipe : (v: VerifiedSkeleton, models: string[]) => offscreen("recipe", { verified: v, models }),
});

// ---------- the local server: reconnect with the last pairing code ----------
const TOKEN_KEY = "bauthToken"; // long-lived token from the server, after pairing once with the 6-digit code
let connecting = false;
async function connect(code?: string) {
  if (HOSTED) return; // hosted mode has no local server (Phase 3 relays agent reads through the B-Auth service)
  if (connecting || bridge.state === "paired") return;
  const saved = code ? undefined : (await chrome.storage.local.get(TOKEN_KEY))[TOKEN_KEY];
  status.pairingSaved = !!saved;
  if (!code && !saved) { push(); return; }
  connecting = true;
  try {
    await bridge.connect(code ? { pairing: code } : { token: String(saved) });
    if (bridge.token) await chrome.storage.local.set({ [TOKEN_KEY]: bridge.token });
    status.pairingSaved = true;
    status.paired = true;
    status.pairError = "";
    S.announceAll(); // the server may have restarted: tell it about every live code again
    bridge.send({ type: "status", nanoReady: status.nano.state === "ready" });
    void probe();
  } catch (e: any) {
    status.paired = false;
    status.pairError = code ? e.message : "";
    // A rejected token means the server's token file was removed: pair again with a code.
    if (!code && /rejected/i.test(String(e?.message))) { await chrome.storage.local.remove(TOKEN_KEY); status.pairingSaved = false; }
  } finally { connecting = false; push(); }
}
bridge.onState = (st) => {
  if (st === "disconnected" && status.paired) {
    status.paired = false;
    push();
    setTimeout(() => void connect(), 3000); // server restarted or connection dropped: try the saved code again
  }
};
bridge.onPolicy = () => push();
bridge.onRequest = async (req) => {
  await ready;
  log(`${req.code}: agent is reading…`);
  let result;
  try { result = await S.answerRead(req.code, req.purpose || ""); }
  catch (e: any) { result = { code: req.code, sites: [], error: String(e?.message ?? e) }; }
  bridge.send({ type: "capture_result", id: req.id, result });
};

// ---------- hosted mode: the B-Auth account ----------
function setCredits(n: unknown) {
  if (typeof n !== "number" || !status.account) return;
  status.account = { ...status.account, credits: n };
  applyHostedPolicy();
  push();
}
async function hostedRecipe(v: VerifiedSkeleton) {
  try { const r = await Acct.requestRecipe(v); setCredits(r.credits); return r; }
  catch (e: any) { setCredits(e?.credits); throw e; }
}
/** Cloud recipes are on while the account has credits; at 0 every page stays on the on-device path. */
function applyHostedPolicy() {
  const a = status.account;
  S.setHostedPolicy(a ? {
    allow_cloud_recipes: a.credits > 0 ? "on" : "off", never_send_hosts: [], vocab_allowlist: [], spotcheck_rate: 0.05,
    recipe_model: "B-Auth service", recipe_model_fallback: "", pii_mode: "tokenize",
  } : null);
  setHostedRecipes(a ? Acct.recipeRpc : null);
}
// Local data (shares, processed pages, placeholders, recipes) belongs to one account. It is wiped when a different
// account signs in or the account signs out, so another account always starts fresh and processes pages anew.
const OWNER_KEY = "bauthOwner";
async function isolate(uid: string | null) {
  const owner = (await chrome.storage.local.get(OWNER_KEY))[OWNER_KEY] ?? null;
  if (owner === uid) return;
  await S.clearAll(); await store.clearAll(); // also on first sign-in: nothing from before this account carries over
  if (uid) await chrome.storage.local.set({ [OWNER_KEY]: uid }); else await chrome.storage.local.remove(OWNER_KEY);
}
// Each account action gets a generation number. Cancelling (or a newer action) bumps it, so a sign-in window that
// was closed, or that never answers, can no longer leave the panel stuck on "Signing in…".
let acctGen = 0;
const SIGN_IN_TIMEOUT_MS = 120_000;
async function account(action: () => Promise<unknown>) {
  const gen = ++acctGen;
  const current = () => gen === acctGen;
  status.accountBusy = true; status.accountError = ""; push();
  try {
    await action();
    if (!current()) return;
    const uid = await Acct.currentUid();
    await isolate(uid);
    if (!current()) return;
    status.account = uid ? await Acct.fetchAccount() : null;
    applyHostedPolicy();
  }
  catch (e: any) { if (current()) status.accountError = String(e?.message ?? e); }
  finally { if (current()) { status.accountBusy = false; push(); lastCodes = ""; lastNano = null; syncHosted(); } }
}
function cancelAccount() {
  acctGen++;
  status.accountBusy = false;
  status.accountError = "";
  push();
}
const signInWithTimeout = () => Promise.race([
  Acct.signIn(),
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Sign-in did not finish. Please try again.")), SIGN_IN_TIMEOUT_MS)),
]);

// Mirror the live codes (host and title only) for bauth_list, and Nano readiness for bauth_status.
let lastCodes = "";
let lastNano: boolean | null = null;
function syncHosted() {
  if (!HOSTED || !status.account) return;
  // One entry per access code, listing every tab shared under it.
  const codes = S.views().map((v) => ({
    code: v.code, tabs: v.tabs.map((t) => ({ host: t.host, title: t.title })), expiresAt: v.expiresAt, revoked: false,
    pages: v.visits.filter((x) => x.status === "done").length,
  }));
  const j = JSON.stringify(codes);
  if (j !== lastCodes) { lastCodes = j; void offscreen("codes", { codes }).catch(() => { lastCodes = ""; }); }
  const nano = status.nano.state === "ready";
  if (nano !== lastNano) { lastNano = nano; void offscreen("nanoReady", { ready: nano }).catch(() => { lastNano = null; }); }
}
if (HOSTED) S.subscribe(syncHosted);

// ---------- keep alive while anything is shared ----------
// A worker with an open WebSocket and recent activity is not stopped; this heartbeat also keeps the connection used.
setInterval(() => {
  if (bridge.state !== "paired") void connect(); // server came back: reconnect with the saved code
  syncHosted(); // also drops codes that just expired
  if (!S.active().length) return;
  chrome.runtime.getPlatformInfo().catch(() => {});
  if (bridge.state === "paired") bridge.send({ type: "status", nanoReady: status.nano.state === "ready" });
}, 20_000);

// ---------- events (top level, so they wake the worker) ----------
chrome.runtime.onSuspend.addListener(() => void S.flush());
const ready = S.restore().then(() => (HOSTED ? account(async () => {}) : connect())).then(() => probe());
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "complete") void ready.then(() => S.onTabComplete(tabId)); });
chrome.tabs.onRemoved.addListener((tabId) => void ready.then(() => S.onTabRemoved(tabId)));
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type === "bauth:changed" && sender.tab?.id != null) { void ready.then(() => S.onPageChanged(sender.tab!.id!)); return; }
  if (m?.target === "background" && m.type === "inboxRead" && HOSTED) {
    // Hosted mode: an agent read relayed by the offscreen document's inbox listener.
    void ready.then(async () => {
      log(`${m.code}: agent is reading…`);
      try { reply({ result: await S.answerRead(String(m.code), String(m.purpose ?? "")) }); }
      catch (e: any) { reply({ error: String(e?.message ?? e) }); }
    });
    return true;
  }
  if (m?.target === "background" && m.type === "appcheck") {
    bridge.appCheckToken(m.appId).then(reply, (e) => reply({ error: String(e?.message ?? e) }));
    return true;
  }
});

// ---------- the side panel (a view) ----------
const ports = new Set<chrome.runtime.Port>();
let pushTimer: ReturnType<typeof setTimeout> | undefined;
function push() {
  if (pushTimer || !ports.size) return;
  pushTimer = setTimeout(async () => {
    pushTimer = undefined;
    const egress = (await store.load()).egress ?? [];
    const msg = { type: "state", status, policy: bridge.policy, sessions: S.views(), egress: egress.slice(0, 30) };
    ports.forEach((p) => { try { p.postMessage(msg); } catch { /* panel closed */ } });
  }, 150);
}
S.subscribe(push);

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "panel") return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port)); // closing the panel changes nothing else
  void ready.then(() => { push(); if (status.nano.state !== "ready") void probe(); });
  port.onMessage.addListener(async (m) => {
    await ready;
    switch (m?.type) {
      case "pair": await connect(String(m.code)); break;
      case "signIn": if (HOSTED) void account(signInWithTimeout); break; // not awaited: Cancel must stay responsive
      case "cancelSignIn": if (HOSTED) cancelAccount(); break;
      case "welcomed":
        if (HOSTED && status.account?.isNew) { status.account = { ...status.account, isNew: false }; void Acct.markWelcomed().catch(() => {}); }
        break;
      case "signOut": if (HOSTED) { await account(Acct.signOut); status.account = null; } break;
      case "rotateToken": {
        if (!HOSTED) break;
        // The new token goes to this panel only, once; it is not kept in state, storage or logs.
        await account(async () => { const r = await Acct.rotateToken(); port.postMessage({ type: "token", token: r.token }); });
        break;
      }
      case "share": await S.shareTabs(Array.isArray(m.tabs) ? m.tabs : [m.tab], m.minutes); break; // one code for all of them
      case "stop": S.revoke(m.code); break;
      case "extend": S.extend(m.code, m.minutes); break;
      case "reread": S.reread(m.code, m.key); break;
      case "sendLayout": S.sendLayout(m.code, m.key); break;
      case "goto": await S.goto(m.code, m.key); break;
      case "toEnv": {
        const v = S.handleValue(m.code, m.handle);
        if (v) bridge.send({ type: "secret_handoff", handle: m.handle, value: v, projectDir: m.dir });
        break;
      }
    }
    push();
  });
});
