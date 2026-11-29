/**
 * Dev-only Chrome API stub, activated with ?mock=1 on the Vite dev server (never in the built extension).
 * It fakes the background runtime well enough to review the panel: a short reconnect, a shared tab with a few
 * pages arriving as if you browsed, sharing more tabs, stopping a code, and a rate-limited recipe.
 * ?mock=1&pair=1 starts unpaired, to see the pairing screen. Also: &hold=reconnect, &read=waiting|reading,
 * &tab=access|receipt|secrets|status and &open=k1 (open that page's details).
 * Hosted build screens: &hosted=1 (signed in), &hosted=1&signin=1 (sign-in screen), &tab=connect, &token=1 (a new
 * token, shown once), &signin=busy (sign-in in progress), &nano=off (Gemini Nano not ready), &new=1 (a new account: welcome pop-up after sign-in). The account and token are
 * obviously fake demo values.
 */
export function installChromeMock() {
  if (typeof window === "undefined") return;
  const g = globalThis as any;
  if (g.chrome?.runtime?.connect) return;

  const params = new URLSearchParams(window.location.search);
  const startUnpaired = params.get("pair") === "1";
  const hosted = params.get("hosted") === "1";
  const demoAccount = { email: "you@gmail.com", plan: "free", credits: params.get("credits") ? Number(params.get("credits")) : 4, hasToken: params.get("token") === "1", mcpUrl: "https://bauth-api-zy5pdzdw3a-uc.a.run.app/mcp", isNew: params.get("new") === "1" };
  const t0 = Date.now();
  const sampleTabs = [
    { id: 11, title: "Dashboard · PayPal × AG Grid", url: "https://dc171pyg4k4gz.cloudfront.net/analytics/dashboard", favIconUrl: "" },
    { id: 12, title: "SaiNivedh26/netfirst", url: "https://github.com/SaiNivedh26/netfirst", favIconUrl: "" },
    { id: 13, title: "Project analysis and upgrade suggestions", url: "https://claude.ai/chat/123", favIconUrl: "" },
    { id: 14, title: "Environment Variables – Vercel", url: "https://vercel.com/acme/web/settings/environment-variables", favIconUrl: "" },
  ];
  const page = (i: number, title: string, fp: string, status: string, recipe: Record<string, unknown>, count: number, ago: number) => ({
    key: `k${i}`, url: sampleTabs[0].url, title, host: "dc171pyg4k4gz.cloudfront.net", path: "/analytics/dashboard", fingerprint: fp,
    firstSeen: t0 - ago - 1000, lastSeen: t0 - ago, count, status, contentHash: "x", recipe, verified: true, guardReason: "",
    canReprocess: true, vocab: { phrases: 8, classes: 242, files: 13 },
    view: ["site: dc171pyg4k4gz.cloudfront.net", "path: /analytics/dashboard", "body", "  main", "    div[grid]  label: ⟨label⟩", "      div[row]  × 6-20", "        div[gridcell]  ⟨text len:S type:email⟩"].join("\n"),
    site: status === "done" ? {
      host: "x", title, markdown: [`# ${title}`, "INV-3337 | {{pii:email_1}} | Open | 31/01/2026", "NF-2025-0104-7212 | {{pii:email_2}} | Open | 06/12/2025"].join("\n"),
      receipt: { host: "x", shared: 12, redacted: 4, withheld: 0, handles: 0, steps: [], notes: ["recipe applied (layout 3fa9c1d2e4b5, gemini-3.5-flash): 10 structured line(s) skipped the relevance pass"] },
    } : undefined,
  });
  let counter = 2;
  const state: any = {
    type: "state",
    status: {
      paired: false, pairingSaved: !startUnpaired, pairError: "", live: "", warm: "warm (4.1s)", nano: { state: "ready", quota: 9000 },
      ...(hosted ? { hosted: true, account: params.get("signin") ? null : demoAccount, accountBusy: params.get("signin") === "busy", accountError: "" } : {}),
      ...(params.get("nano") === "off" ? { nano: { state: "downloadable" } } : {}),
    },
    policy: { source: "remote-config", values: { allow_cloud_recipes: "on" } },
    sessions: [{
      code: "a#1", tab: { tabId: 11, url: sampleTabs[0].url, title: sampleTabs[0].title, host: "dc171pyg4k4gz.cloudfront.net" },
      tabs: [{ tabId: 11, url: sampleTabs[0].url, title: sampleTabs[0].title, host: "dc171pyg4k4gz.cloudfront.net" }], currentKeys: ["k3"],
      createdAt: t0 - 600_000, expiresAt: t0 + 3_000_000, closed: false, currentKey: "k3", reads: 2,
      visits: [
        page(1, "Receivables", "3fa9c1d2e4b5aa", "done", { state: "applied", rules: [{ match: { header: "customer" }, action: "redact", kind: "pii.email" }, { match: { tag: "nav" }, action: "drop" }] }, 3, 120_000),
        page(2, "Cash & payouts", "b71e0c4f9a2211", "done", { state: "waiting", until: t0 + 42_000, note: "rate limited (attempt 1); retrying automatically" }, 1, 60_000),
        page(3, "Catalogue", "3fa9c1d2e4b5aa", "processing", { state: "off" }, 1, 2_000),
      ],
      placeholders: [["email_1", "test@test.com"], ["email_2", "billing@global-freight-example.com"]], handles: ["dc171_stripe_1"],
    }],
    egress: [{ at: t0 - 300_000, host: "dc171pyg4k4gz.cloudfront.net", path: "/analytics/dashboard", bytes: 14769, hash: "3fa9c1d2e4", model: "gemini-3.5-flash", ok: true, note: "7 rules in 4.1s" }],
  };
  // &story=vercel: the shared tab is a Vercel deployments page (the demo film's story). Names are made up.
  if (params.get("story") === "vercel") {
    const NL = String.fromCharCode(10);
    const url = "https://vercel.com/acme/web/deployments";
    sampleTabs[0] = { id: 11, title: "Deployments – web – Vercel", url, favIconUrl: "" };
    sampleTabs[3] = { id: 14, title: "Customers – Admin", url: "https://admin.acme.io/customers", favIconUrl: "" };
    const s0 = state.sessions[0];
    s0.tab = { tabId: 11, url, title: sampleTabs[0].title, host: "vercel.com" };
    const receipt = { host: "x", shared: 12, redacted: 4, withheld: 0, handles: 0, steps: [], notes: ["recipe applied (layout 3fa9c1d2e4b5, gemini-3.5-flash): 10 structured line(s) skipped the relevance pass"] };
    const pv = (i: number, title: string, path: string, fp: string, status: string, recipe: Record<string, unknown>, count: number, ago: number, md: string[]) => ({
      ...page(i, title, fp, status, recipe, count, ago), url, host: "vercel.com", path,
      view: ["site: vercel.com", `path: ${path}`, "body", "  main", "    table  label: ⟨label⟩", "      tr  × 6-20", "        td  ⟨text len:S type:name⟩"].join(NL),
      site: status === "done" ? { host: "x", title, markdown: md.join(NL), receipt } : undefined,
    });
    s0.visits = [
      pv(1, "Deployments", "/:seg/:seg/deployments", "3fa9c1d2e4b5aa", "done", { state: "applied", rules: [{ match: { header: "author" }, action: "redact", kind: "pii.name" }, { match: { tag: "nav" }, action: "drop" }] }, 3, 120_000,
        ["# Deployments", "demo-v1.2 | Production | Ready | main | Aug 17 | {{pii:name_1}}", "Merge pull request #1 | Production | Ready | main | Aug 17 | {{pii:name_1}}", "demo-v1 | Preview | Ready | main | Aug 15 | {{pii:name_2}}"]),
      pv(2, "Deployment · demo-v1.2", "/:seg/:seg/:id", "b71e0c4f9a2211", "done", { state: "applied" }, 1, 60_000,
        ["# demo-v1.2", "Production · Ready · built in 41s", "Committed by {{pii:name_1}} ({{pii:email_1}})"]),
      pv(3, "Project · web", "/:seg/:seg", "c4d81e2f0a7712", "processing", { state: "off" }, 1, 2_000, []),
    ];
    s0.placeholders = [["name_1", "Jane Doe"], ["email_1", "jane@acme.io"], ["name_2", "Omar Haddad"]];
    s0.handles = ["vercel_token_1"];
    state.egress = [{ at: t0 - 300_000, host: "vercel.com", path: "/:seg/:seg/deployments", bytes: 9842, hash: "3fa9c1d2e4", model: "gemini-3.5-flash", ok: true, note: "6 rules in 3.8s" }];
  }
  // &empty=1: nothing shared yet (the share flow starts here).
  if (params.get("empty") === "1") state.sessions = [];

  const listeners: ((m: unknown) => void)[] = [];
  const push = () => listeners.forEach((f) => f(JSON.parse(JSON.stringify(state))));
  // A short reconnect with the saved pairing, then the Catalogue page finishes processing.
  // ?hold=reconnect keeps the reconnect screen up (for screenshots).
  if (!startUnpaired && params.get("hold") !== "reconnect") setTimeout(() => { state.status.paired = true; state.status.pairingSaved = true; push(); }, 1800);
  setTimeout(() => {
    const v = state.sessions[0]?.visits[2];
    if (v) Object.assign(v, params.get("story") === "vercel" ? { status: "done", recipe: { state: "applied" }, lastSeen: Date.now() } : page(3, "Catalogue", "3fa9c1d2e4b5aa", "done", { state: "applied" }, 1, 0));
    push();
  }, 6000);
  // A simulated agent read on a#1: waits (blue) for pages, then reads (green). ?read=waiting|reading pins one state.
  const pinned = params.get("read");
  const setReading = (r?: string) => { if (state.sessions[0]) { state.sessions[0].reading = r; push(); } };
  if (pinned === "waiting" || pinned === "reading") setTimeout(() => setReading(pinned), 2200);
  // &creditCycle=1: credits go 1 -> 0 -> 1 -> 0 every 3 s (to check the out-of-credits pop-up comes back).
  if (hosted && params.get("creditCycle") === "1") setInterval(() => { const a = state.status.account; if (a) { a.credits = a.credits ? 0 : 1; push(); } }, 3000);
  if (hosted && params.get("token") === "1") setTimeout(() => listeners.forEach((f) => f({ type: "token", token: "bauth_DEMO-token-not-real-shown-once-in-the-panel" })), 900);
  else setInterval(() => { setReading("waiting"); setTimeout(() => setReading("reading"), 4000); setTimeout(() => setReading(undefined), 6500); }, 14_000);

  const noop = () => {};
  const ev = { addListener: noop, removeListener: noop };
  g.chrome = {
    runtime: {
      getURL: (p: string) => `/${p}`,
      connect: () => {
        setTimeout(push, 60);
        return {
          onMessage: { addListener: (f: (m: unknown) => void) => listeners.push(f) },
          onDisconnect: { addListener: noop },
          postMessage: (m: any) => {
            if (m.type === "pair") { state.status.paired = m.code === "123456"; state.status.pairingSaved = state.status.paired; state.status.pairError = state.status.paired ? "" : "Pairing rejected (the mock accepts 123456)"; }
            if (m.type === "signIn") { state.status.accountBusy = true; push(); setTimeout(() => { state.status.accountBusy = false; state.status.account = demoAccount; push(); }, 1500); }
            if (m.type === "cancelSignIn") state.status.accountBusy = false;
            if (m.type === "welcomed" && state.status.account) state.status.account.isNew = false;
            if (m.type === "signOut") state.status.account = null;
            if (m.type === "rotateToken") { state.status.account = { ...state.status.account, hasToken: true }; setTimeout(() => listeners.forEach((f) => f({ type: "token", token: "bauth_DEMO-token-not-real-shown-once-in-the-panel" })), 30); }
            if (m.type === "stop") state.sessions = state.sessions.filter((s: any) => s.code !== m.code);
            if (m.type === "extend") state.sessions.forEach((s: any) => { if (s.code === m.code) s.expiresAt += m.minutes * 60_000; });
            if (m.type === "share") {
              const tabs = (m.tabs ?? [m.tab]).map((t: any) => ({ tabId: t.id, url: t.url, title: t.title, host: t.host }));
              state.sessions.push({
                code: `a#${counter++}`, tab: tabs[0], tabs,
                createdAt: Date.now(), expiresAt: Date.now() + m.minutes * 60_000, closed: false, currentKey: undefined, currentKeys: [], reads: 0, visits: [], placeholders: [], handles: [],
              });
            }
            push();
          },
        };
      },
    },
    tabs: { query: async (q?: any) => (q?.active ? [sampleTabs[1]] : sampleTabs), onUpdated: ev, onRemoved: ev, onCreated: ev, onActivated: ev },
    permissions: { request: async () => true },
    storage: { local: { get: async () => ({}), set: async () => {} } },
  };
}
