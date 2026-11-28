import { afterAll, beforeAll, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { AuthError, hashToken } from "../src/auth";
import { createApp } from "../src/server";
import { memoryStore, READS_PER_DAY } from "../src/store";
import { READS_PER_MINUTE } from "../src/mcp";

const store = memoryStore();
let clock = Date.UTC(2026, 10, 29, 12, 0, 0);
const server = createApp({ store, now: () => clock, readWaitMs: 300, verify: async () => { throw new AuthError("unused"); } });
let base = "";
const TOKEN = "bauth_" + "t".repeat(43);

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await store.ensureUser("u1", "u1@gmail.com");
  await store.rotateToken("u1", hashToken(TOKEN), clock);
  store.shared.set("u1", [{ code: "a#1", tabs: [{ host: "mail.example.com", title: "Inbox" }], expiresAt: clock + 5 * 60_000, revoked: false, pages: 2 }]);
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

let id = 0;
async function rpc(method: string, params: unknown, token = TOKEN) {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  return { status: r.status, body: r.status === 200 ? await r.json() : await r.text() };
}
const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await rpc("tools/call", { name, arguments: args })).body.result.content[0].text as string;

it("refuses agents without a valid token", async () => {
  const r = await rpc("tools/list", {}, "bauth_" + "x".repeat(43));
  expect(r.status).toBe(401);
});

it("initializes and lists the three tools", async () => {
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  expect(init.body.result.serverInfo.name).toBe("bauth");
  const tools = (await rpc("tools/list", {})).body.result.tools.map((t: any) => t.name).sort();
  expect(tools).toEqual(["bauth_list", "bauth_read", "bauth_status"]);
});

it("bauth_list shows host and title only", async () => {
  const t = await call("bauth_list");
  expect(t).toContain("a#1: mail.example.com (Inbox)");
  expect(t).toContain("5 min 0 s left");
});

it("bauth_status reflects the extension's presence", async () => {
  expect(await call("bauth_status")).toContain("online=False");
  store.present.set("u1", { seenAt: clock - 60_000, nanoReady: true });
  expect(await call("bauth_status")).toBe("online=True nano_ready=true");
});

it("bauth_read relays through the inbox, renders the result and leaves nothing behind", async () => {
  store.answer = async ({ code, purpose }) => ({
    code, sites: [{ host: "mail.example.com", title: "Inbox", markdown: `Hello {{pii:name_1}} (${purpose})`, receipt: { shared: 3, redacted: 1, withheld: 0, handles: 0, steps: [{ engine: "nano" }] } as any }],
  });
  const t = await call("bauth_read", { code: "A#1", purpose: "triage" });
  expect(t).toContain("## mail.example.com — Inbox");
  expect(t).toContain("Hello {{pii:name_1}} (triage)");
  expect(t).toContain("Placeholders like");
  expect(store.inbox.size).toBe(0);
});

it("bauth_read: unknown code, no answer, and extension errors", async () => {
  expect(await call("bauth_read", { code: "z#9" })).toMatch(/^ERROR UNKNOWN_CODE/);
  store.answer = () => new Promise(() => {}); // extension never answers
  expect(await call("bauth_read", { code: "a#1" })).toMatch(/^ERROR NO_ANSWER/);
  expect(store.inbox.size).toBe(0);
  store.answer = async ({ code }) => ({ code, sites: [], error: "EXPIRED: This code has expired" });
  expect(await call("bauth_read", { code: "a#1" })).toBe("ERROR EXPIRED: This code has expired");
});

it("rate limits: per minute and per day", async () => {
  store.answer = async ({ code }) => ({ code, sites: [] });
  clock += 120_000;
  store.shared.get("u1")![0].expiresAt = clock + 600_000;
  for (let i = 0; i < READS_PER_MINUTE; i++) expect(await call("bauth_read", { code: "a#1" })).toBe("(no content)");
  expect(await call("bauth_read", { code: "a#1" })).toMatch(/^ERROR RATE_LIMITED/);
  clock += 61_000;
  store.shared.get("u1")![0].expiresAt = clock + 600_000;
  const today = new Date(clock).toISOString().slice(0, 10).replace(/-/g, "");
  store.reads.set(`u1/${today}`, READS_PER_DAY);
  expect(await call("bauth_read", { code: "a#1" })).toMatch(/^ERROR DAILY_LIMIT/);
});
