import { afterAll, beforeAll, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { AuthError, hashToken } from "../src/auth";
import { createApp, EXTENSION_ORIGIN } from "../src/server";
import { memoryStore, START_CREDITS } from "../src/store";

// Fake Firebase: "good-<uid>-<padding>" is a valid ID token for <uid>; anything else is rejected.
const store = memoryStore();
let clock = 1_000_000;
const server = createApp({
  store,
  now: () => clock,
  verify: async (t) => {
    const m = /^good-(\w+)-/.exec(t);
    if (!m) throw new AuthError("invalid_id_token");
    return { uid: m[1], email: `${m[1]}@gmail.com` };
  },
});
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const idt = (uid: string) => `good-${uid}-${"x".repeat(24)}`;
const post = (path: string, token?: string) =>
  fetch(`${base}${path}`, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} });

it("answers the health check", async () => {
  const r = await fetch(`${base}/health`);
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ ok: true, service: "bauth-api" });
});

it("unknown routes are 404 and leak nothing", async () => {
  const r = await fetch(`${base}/nope?token=secret`);
  expect(r.status).toBe(404);
  expect(await r.text()).not.toContain("secret");
});

it("rejects /account without a valid Google sign-in", async () => {
  expect((await post("/account")).status).toBe(401);
  expect((await post("/account", "bad-token-" + "y".repeat(24))).status).toBe(401);
});

it("first sign-in creates the profile with the starting credits, once", async () => {
  const a = await (await post("/account", idt("alice"))).json();
  expect(a).toMatchObject({ email: "alice@gmail.com", credits: START_CREDITS, hasToken: false, plan: "free" });
  expect(a.mcpUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  store.users.get("alice")!.credits = 7; // spent some
  const again = await (await post("/account", idt("alice"))).json();
  expect(again.credits).toBe(7); // not reset by signing in again
});

it("marks new sign-ups as new until the welcome tips were shown", async () => {
  expect((await (await post("/account", idt("dana"))).json()).isNew).toBe(true);
  expect((await post("/account/welcomed", idt("dana"))).status).toBe(200);
  expect((await (await post("/account", idt("dana"))).json()).isNew).toBe(false);
  store.users.get("dana")!.welcomed = undefined; // accounts created before the flag existed are not new
  expect((await (await post("/account", idt("dana"))).json()).isNew).toBe(false);
});

it("creates and rotates the MCP token; only the hash is stored and the old one stops working", async () => {
  const r1 = await (await post("/account/token", idt("bob"))).json();
  expect(r1.token).toMatch(/^bauth_[A-Za-z0-9_-]{43}$/);
  expect(r1.hasToken).toBe(true);
  expect(store.users.get("bob")!.tokenHash).toBe(hashToken(r1.token));
  expect(JSON.stringify([...store.users.values(), ...store.tokens.entries()])).not.toContain(r1.token);
  expect(await store.userForToken(hashToken(r1.token))).toBe("bob");

  expect((await post("/account/token", idt("bob"))).status).toBe(429); // too soon
  clock += 11_000;
  const r2 = await (await post("/account/token", idt("bob"))).json();
  expect(r2.token).not.toBe(r1.token);
  expect(await store.userForToken(hashToken(r1.token))).toBeNull();
  expect(await store.userForToken(hashToken(r2.token))).toBe("bob");
  expect((await (await post("/account", idt("bob"))).json()).token).toBeUndefined(); // never shown again
});

it("counts demo downloads by people and redirects to the file", async () => {
  const get = (ua: string) => fetch(`${base}/bauth-demo.zip`, { redirect: "manual", headers: { "user-agent": ua } });
  const r = await get("Mozilla/5.0 Chrome/138");
  expect(r.status).toBe(302);
  expect(r.headers.get("location")).toBe("https://bauth-demo.web.app/files/bauth-demo.zip");
  await get("curl/8.0");
  const n = [...store.reads.entries()].filter(([k]) => k.startsWith("downloads/")).reduce((a, [, v]) => a + v, 0);
  expect(n).toBe(1); // the curl request was not counted
});

it("disabled accounts are refused", async () => {
  await post("/account", idt("carol"));
  store.users.get("carol")!.disabled = true;
  expect((await post("/account", idt("carol"))).status).toBe(401);
});

it("CORS: only the B-Auth extension origin", async () => {
  const ok = await fetch(`${base}/account`, { method: "OPTIONS", headers: { origin: EXTENSION_ORIGIN } });
  expect(ok.status).toBe(204);
  expect(ok.headers.get("access-control-allow-origin")).toBe(EXTENSION_ORIGIN);
  const bad = await fetch(`${base}/account`, { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  expect(bad.status).toBe(403);
  expect(bad.headers.get("access-control-allow-origin")).toBeNull();
});
