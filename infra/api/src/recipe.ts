/**
 * /recipe: the hosted cloud door (Phase 4). The only place the hosted product calls a cloud model.
 *
 *   POST /recipe        { skeleton }  -> re-verify the layout, take 1 credit, ask Gemini (Firebase AI Logic, server-side),
 *                                        validate and store the recipe for THIS user; refund the credit on failure.
 *   POST /recipe/get    { host, path, fingerprint } -> this user's recipe for the layout (+ other layouts of the path)
 *   POST /recipe/stale  { host, path, fingerprint, reason } -> never apply it again until rebuilt
 *
 * What reaches Gemini is the verified skeleton only: tags, roles, confirmed template words and value-type
 * placeholders. The extension already ran the full egress guard (including the cross-check against the page's own
 * text, which never leaves the device); the server re-runs every check it can without page text: schema, closed
 * tag/role vocabularies, text-token grammar, path grammar, size and depth. Recipes are stored per user.
 */
import {
  verifySkeleton, isVerified, recipePrompt, recipeResponseSchema, parseRecipe, skeletonHash,
  HASH_TOKEN, LABEL_PLACEHOLDER, type Skeleton, type VerifiedSkeleton,
} from "@bauth/pipeline";
import type { StoredRecipe, Store } from "./store";

export const RECIPE_MODELS = (process.env.RECIPE_MODELS ?? "gemini-3.5-flash,gemini-3.5-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MS = 45_000;
const RETRYABLE = /429|500|503|overloaded|high demand|quota|resource.?exhausted|timeout|aborted|deadline/i;

/** Calls one model with the recipe prompt; returns its JSON text. Injected so tests never call Gemini. */
export type Generate = (prompt: string, model: string, schema: unknown) => Promise<string>;

/**
 * Gemini through Firebase AI Logic (firebase/ai, Agent Platform / Vertex AI backend), the same library and settings
 * as the extension's cloud door (packages/extension/src/cloud-door.ts), run here so credits cannot be bypassed.
 * Firebase AI Logic enforces App Check; the service mints its own App Check token with the Admin SDK (service
 * account, custom role with only firebaseappcheck.tokens.mint). The token never leaves this process.
 */
export async function aiLogicGenerate(): Promise<Generate> {
  const { initializeApp: initAdmin, getApps: adminApps } = await import("firebase-admin/app");
  const { getAppCheck } = await import("firebase-admin/app-check");
  const { initializeApp } = await import("firebase/app");
  const { initializeAppCheck, CustomProvider } = await import("firebase/app-check");
  const { getAI, getGenerativeModel, AgentPlatformBackend, InferenceMode } = await import("firebase/ai");

  const appId = need("BAUTH_APP_ID");
  if (!adminApps().length) initAdmin({ projectId: process.env.BAUTH_PROJECT });
  const app = initializeApp({ apiKey: need("BAUTH_WEB_API_KEY"), projectId: need("BAUTH_PROJECT"), appId }, "recipe-door");
  initializeAppCheck(app, {
    // Minted on demand and cached by the App Check SDK until it nears expiry (30 min tokens).
    provider: new CustomProvider({ getToken: async () => {
      const t = await getAppCheck().createToken(appId, { ttlMillis: 30 * 60_000 });
      return { token: t.token, expireTimeMillis: Date.now() + t.ttlMillis };
    } }),
    isTokenAutoRefreshEnabled: false,
  });
  const ai = getAI(app, { backend: new AgentPlatformBackend(process.env.VERTEX_LOCATION ?? "global") });
  return async (prompt, model, schema) => {
    const m = getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_IN_CLOUD,
      inCloudParams: { model, generationConfig: { responseMimeType: "application/json", responseSchema: schema as any, temperature: 0 } },
    } as any, { timeout: TIMEOUT_MS });
    const res = await Promise.race([
      m.generateContent(prompt),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timeout after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS + 2000)),
    ]);
    return res.response.text();
  };
}
function need(k: string): string {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
}

/**
 * The words the extension confirmed as template (from the site's public files) are not sent separately; the
 * skeleton carries them. The server checks their FORM (labels, class tokens, path segments), not their origin.
 */
function vocabOf(skel: Skeleton) {
  const phrases = new Set<string>(), classes = new Set<string>();
  const walk = (n: any) => {
    if (typeof n?.l === "string" && n.l !== LABEL_PLACEHOLDER) phrases.add(n.l);
    for (const c of n?.c ?? []) if (typeof c === "string" && c !== HASH_TOKEN) classes.add(c);
    (n?.k ?? []).forEach(walk);
  };
  walk((skel as any)?.root);
  const segments = String((skel as any)?.path ?? "").split("/").filter(Boolean);
  return { phrases: [...phrases], classes: [...classes], segments };
}

export function reverify(skel: unknown): VerifiedSkeleton | { error: string } {
  if (!skel || typeof skel !== "object") return { error: "bad_skeleton" };
  const v = verifySkeleton(skel as Skeleton, [], { site: vocabOf(skel as Skeleton) });
  return isVerified(v) ? v : { error: `rejected: ${v.reason}` };
}

const asStr = (x: unknown, max = 300) => (typeof x === "string" && x.length <= max ? x : null);

export function recipeHandlers(store: Store, generate: () => Promise<Generate>, now: () => number) {
  let gen: Generate | null = null;

  async function build(uid: string, body: any) {
    const v = reverify(body?.skeleton);
    if ("error" in v) return { status: 400, body: { error: v.error } };
    const debit = await store.debitCredit(uid, now());
    if (!debit.ok) {
      const status = debit.reason === "slow_down" ? 429 : debit.reason === "daily_cap" ? 503 : 402;
      return { status, body: { error: debit.reason } };
    }
    const prompt = recipePrompt(v);
    gen ??= await generate();
    let last = "";
    for (const model of RECIPE_MODELS) {
      const t0 = Date.now();
      try {
        const text = await gen(prompt, model, recipeResponseSchema);
        const parsed = parseRecipe(text, v);
        if (!parsed.ok || !parsed.recipe.regions.length) { last = parsed.ok ? "no usable rules" : parsed.reason; break; }
        const fingerprint = await skeletonHash(v); // computed here, not taken from the client
        // JSON round trip drops undefined optional fields (Firestore rejects undefined values).
        const rules = JSON.parse(JSON.stringify({ regions: parsed.recipe.regions, fields: parsed.recipe.fields }));
        const r: StoredRecipe = { host: v.host, path: v.path, fingerprint, regions: rules.regions, fields: rules.fields, model, createdAt: now() };
        await store.putRecipe(uid, r);
        return { status: 200, body: { text, model, ms: Date.now() - t0, bytesSent: Buffer.byteLength(prompt), fingerprint, credits: debit.credits } };
      } catch (e: any) {
        last = String(e?.message ?? e).slice(0, 160);
        if (!RETRYABLE.test(last)) break;
      }
    }
    const credits = await store.refundCredit(uid); // nothing usable came back: the credit is returned
    console.warn(JSON.stringify({ severity: "WARNING", message: "recipe_failed", reason: last.slice(0, 120) }));
    return { status: 502, body: { error: `recipe_failed: ${last}`, credits } };
  }

  async function get(uid: string, body: any) {
    const host = asStr(body?.host), path = asStr(body?.path), fp = asStr(body?.fingerprint, 128);
    if (!host || !path || !fp) return { status: 400, body: { error: "bad_request" } };
    const all = await store.recipes(uid, host, path);
    const hit = all.find((r) => r.fingerprint === fp);
    const others = all.filter((r) => r.fingerprint !== fp && !r.stale);
    return {
      status: 200,
      body: {
        recipe: hit ? { regions: hit.regions, fields: hit.fields, model: hit.model, createdAt: hit.createdAt } : null,
        stale: hit?.stale ?? null,
        others: others.length,
        candidates: others.slice(0, 5).map((r) => ({ regions: r.regions, fields: r.fields, fingerprint: r.fingerprint, model: r.model, createdAt: r.createdAt })),
      },
    };
  }

  async function stale(uid: string, body: any) {
    const host = asStr(body?.host), path = asStr(body?.path), fp = asStr(body?.fingerprint, 128), reason = asStr(body?.reason, 200) ?? "stale";
    if (!host || !path || !fp) return { status: 400, body: { error: "bad_request" } };
    await store.markStale(uid, host, path, fp, reason);
    return { status: 200, body: { ok: true } };
  }

  return { build, get, stale };
}
