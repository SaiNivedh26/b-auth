import { afterAll, beforeAll, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSkeleton, verifySkeleton, isVerified, rawStrings, skeletonHash, type RawNode } from "@bauth/pipeline";
import { AuthError } from "../src/auth";
import { createApp } from "../src/server";
import { memoryStore, START_CREDITS } from "../src/store";
import type { Generate } from "../src/recipe";

// A real layout, built and verified exactly as the extension does (values never reach the skeleton).
const T = (t: string, extra: Partial<RawNode> = {}): RawNode => ({ t, ...extra });
const tree = T("body", { k: [
  T("h1", { x: ["Customers"] }),
  T("table", { c: "table", k: [
    T("tr", { k: [T("th", { x: ["Name"] }), T("th", { x: ["Email"] })] }),
    ...["Jane Doe|jane@x.io", "Omar Haddad|omar@x.io"].map((r) => T("tr", { c: "row", k: r.split("|").map((v) => T("td", { x: [v] })) })),
  ] }),
] });
const url = "https://app.example.com/customers";
const G = { site: { phrases: ["customers", "name", "email"], classes: ["table", "row"], segments: [] } };
const skel = buildSkeleton(tree, url, G);
const verified = verifySkeleton(skel, [...rawStrings(tree), url], G);
const GOOD = JSON.stringify({ regions: [{ match: { header: "Email" }, action: "redact", kind: "pii.email" }], fields: ["Name", "Email"] });

const store = memoryStore();
let clock = 1_000_000;
const prompts: string[] = [];
let answer: (model: string) => Promise<string> = async () => GOOD;
const fakeGemini: Generate = async (prompt, model) => { prompts.push(prompt); return answer(model); };
const server = createApp({
  store, now: () => clock, generate: async () => fakeGemini,
  verify: async (t) => { const m = /^good-(\w+)-/.exec(t); if (!m) throw new AuthError("x"); return { uid: m[1], email: `${m[1]}@gmail.com` }; },
});
let base = "";
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const idt = (uid: string) => `good-${uid}-${"x".repeat(24)}`;
async function post(path: string, uid: string | null, body: unknown) {
  const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(uid ? { authorization: `Bearer ${idt(uid)}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
}

it("the fixture layout passes the extension's guard", () => { expect(isVerified(verified)).toBe(true); });

it("needs a signed-in account", async () => {
  expect((await post("/recipe", null, { skeleton: skel })).status).toBe(401);
});

it("builds a recipe: 1 credit, only the skeleton goes to Gemini, stored for this user only", async () => {
  const r = await post("/recipe", "alice", { skeleton: skel });
  expect(r.status).toBe(200);
  expect(r.body.credits).toBe(START_CREDITS - 1);
  expect(r.body.fingerprint).toBe(await skeletonHash(skel));
  expect(prompts.at(-1)).not.toMatch(/Jane|Omar|jane@x\.io/);

  const saved = [...store.stored.values()].at(-1)!;
  expect(JSON.stringify(saved.regions)).toBe(JSON.stringify(JSON.parse(JSON.stringify(saved.regions)))); // no undefined left
  expect(Object.values((saved.regions[0] as any).match)).not.toContain(undefined);
  const mine = await post("/recipe/get", "alice", { host: skel.host, path: skel.path, fingerprint: r.body.fingerprint });
  expect(mine.body.recipe.regions).toHaveLength(1);
  const theirs = await post("/recipe/get", "bob", { host: skel.host, path: skel.path, fingerprint: r.body.fingerprint });
  expect(theirs.body.recipe).toBeNull(); // another account processes the page anew
  expect(theirs.body.others).toBe(0);
});

it("one call per 8 s per user", async () => {
  expect((await post("/recipe", "alice", { skeleton: skel })).body.error).toBe("slow_down");
  clock += 9_000;
});

it("refunds the credit when Gemini fails, and tries the fallback model on overload", async () => {
  const before = store.users.get("alice")!.credits;
  const tried: string[] = [];
  answer = async (m) => { tried.push(m); throw new Error("503 overloaded"); };
  const r = await post("/recipe", "alice", { skeleton: skel });
  expect(r.status).toBe(502);
  expect(tried.length).toBe(2);
  expect(store.users.get("alice")!.credits).toBe(before);
  clock += 9_000;
  answer = async () => JSON.stringify({ regions: [{ match: { tag: "marquee" }, action: "drop" }], fields: [] }); // nothing usable
  expect((await post("/recipe", "alice", { skeleton: skel })).status).toBe(502);
  expect(store.users.get("alice")!.credits).toBe(before);
  answer = async () => GOOD;
});

it("rejects skeletons that break the guard (unknown tags, value-like text)", async () => {
  clock += 9_000;
  const bad = JSON.parse(JSON.stringify(skel));
  bad.root.k = [{ t: "script", x: "jane@x.io" }];
  const r = await post("/recipe", "alice", { skeleton: bad });
  expect(r.status).toBe(400);
  expect(r.body.error).toMatch(/^rejected/);
});

it("out of credits: 402 and no Gemini call", async () => {
  clock += 9_000;
  store.users.get("alice")!.credits = 0;
  const n = prompts.length;
  expect((await post("/recipe", "alice", { skeleton: skel })).status).toBe(402);
  expect(prompts.length).toBe(n);
});

it("stale recipes are reported as stale", async () => {
  const fp = await skeletonHash(skel);
  await post("/recipe/stale", "alice", { host: skel.host, path: skel.path, fingerprint: fp, reason: "spot check failed" });
  const g = await post("/recipe/get", "alice", { host: skel.host, path: skel.path, fingerprint: fp });
  expect(g.body.stale).toBe("spot check failed");
});

it("one door: only src/recipe.ts in the service calls a model", () => {
  const dir = join(__dirname, "..", "src");
  const callers = readdirSync(dir).filter((f) => /generateContent|firebase\/ai|@google\/genai|aiplatform/.test(readFileSync(join(dir, f), "utf8")));
  expect(callers).toEqual(["recipe.ts"]);
});
