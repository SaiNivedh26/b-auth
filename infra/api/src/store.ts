/**
 * Account storage (infra/PLAN.md section 4). Two implementations: Firestore (Cloud Run, Admin SDK with the service
 * account, so the security rules do not apply here) and in-memory (tests). Every change runs in one transaction.
 */
import { createHash } from "node:crypto";
import type { CaptureResult } from "@bauth/shared";

export const START_CREDITS = 5;
/** Agent reads are free but limited (infra/PLAN.md section 5). */
export const READS_PER_DAY = 1000;
/** How long an agent read waits for the extension; Cloud Run's request timeout is 130 s. */
export const READ_WAIT_MS = 120_000;
/** Inbox docs delete themselves after this (Firestore TTL backstop; the server deletes them right after a read). */
export const INBOX_TTL_MS = 10 * 60_000;

/** Cloud recipes (Phase 4): 1 credit per Gemini call, at most one call per user every 8 s, and a global daily cap. */
export const RECIPE_GAP_MS = 8_000;
export const GEMINI_DAILY_CAP = Number(process.env.GEMINI_DAILY_CAP ?? 500);

/** A stored recipe: layout rules only (no page values). Stored per user, never shared across accounts. */
export interface StoredRecipe {
  host: string; path: string; fingerprint: string;
  regions: unknown[]; fields: unknown[]; model: string; createdAt: number; stale?: string | null;
}
export type Debit = { ok: true; credits: number } | { ok: false; reason: "no_credits" | "slow_down" | "daily_cap" | "no_user" };

/** A share code as the extension publishes it: host and title only, never page content. */
export interface SharedCode { code: string; tabs: { host: string; title: string }[]; expiresAt: number; revoked: boolean; pages: number }
export interface Presence { seenAt: number; nanoReady: boolean }

/** Firestore document ID for a share code like "a#1". */
export const codeId = (code: string) => code.trim().toLowerCase().replace(/[^a-z0-9]/g, "-");
const day = (now: number) => new Date(now).toISOString().slice(0, 10).replace(/-/g, "");
/** Download stats are kept per India day (UTC+5:30), the team's time zone; infra/scripts/stats.sh reads them the same way. */
export const istDay = (now: number) => day(now + 330 * 60_000);

export interface User {
  uid: string;
  email: string;
  plan: "free";
  credits: number;
  tokenHash: string | null;
  tokenRotatedAt: number | null;
  /** false only for accounts that have not seen the welcome tips yet (new sign-ups); missing on older accounts. */
  welcomed?: boolean;
  disabled: boolean;
  createdAt: number;
}

export interface Store {
  /** Returns the profile, creating it with START_CREDITS on first sign-in. Idempotent. */
  ensureUser(uid: string, email: string): Promise<User>;
  /** Replaces the user's MCP token hash (the old token stops working at once). */
  rotateToken(uid: string, hash: string, now: number): Promise<void>;
  /** The user a token hash belongs to (Phase 3 uses this for /mcp). */
  userForToken(hash: string): Promise<string | null>;
  /** The welcome tips were shown: the account is no longer new. */
  markWelcomed(uid: string): Promise<void>;
  /** One more download of the demo extension (stats/downloads and stats/downloads/days/{istDay}). */
  countDownload(now: number): Promise<void>;

  // ---- relay (Phase 3) ----
  codes(uid: string): Promise<SharedCode[]>;
  presence(uid: string): Promise<Presence | null>;
  /** Counts one agent read for today; false when the daily limit is reached. */
  countRead(uid: string, now: number): Promise<boolean>;
  /**
   * Puts a read request in the user's inbox, waits for the extension's answer, then deletes the request (so cleaned
   * page text is not kept). null when the extension did not answer in time.
   */
  relayRead(uid: string, code: string, purpose: string, now: number, waitMs: number): Promise<CaptureResult | null>;

  // ---- recipes (Phase 4) ----
  /** Takes 1 credit in one transaction (with the per-user gap and the global daily cap). */
  debitCredit(uid: string, now: number): Promise<Debit>;
  /** Gives the credit back when Gemini failed or returned nothing usable. */
  refundCredit(uid: string): Promise<number>;
  /** This user's recipes for host + path (all layouts), newest first. */
  recipes(uid: string, host: string, path: string): Promise<StoredRecipe[]>;
  putRecipe(uid: string, r: StoredRecipe): Promise<void>;
  markStale(uid: string, host: string, path: string, fingerprint: string, reason: string): Promise<void>;
}

const fresh = (uid: string, email: string, now: number): User => ({
  uid, email, plan: "free", credits: START_CREDITS, tokenHash: null, tokenRotatedAt: null, disabled: false, createdAt: now, welcomed: false,
});

type Answer = (req: { code: string; purpose: string }) => Promise<CaptureResult | null>;
export function memoryStore(): Store & {
  users: Map<string, User>; tokens: Map<string, string>; shared: Map<string, SharedCode[]>; present: Map<string, Presence>;
  reads: Map<string, number>; inbox: Map<string, unknown>; answer: Answer;
  stored: Map<string, StoredRecipe>; geminiToday: number; lastRecipe: Map<string, number>;
} {
  const users = new Map<string, User>();
  const tokens = new Map<string, string>();
  const self = {
    users, tokens,
    shared: new Map<string, SharedCode[]>(),
    present: new Map<string, Presence>(),
    reads: new Map<string, number>(),
    inbox: new Map<string, unknown>(),
    answer: (async () => null) as Answer,
    stored: new Map<string, StoredRecipe>(),
    geminiToday: 0,
    lastRecipe: new Map<string, number>(),
    async debitCredit(uid: string, now: number): Promise<Debit> {
      const u = users.get(uid);
      if (!u) return { ok: false, reason: "no_user" };
      if (u.credits <= 0) return { ok: false, reason: "no_credits" };
      if (now - (self.lastRecipe.get(uid) ?? 0) < RECIPE_GAP_MS) return { ok: false, reason: "slow_down" };
      if (self.geminiToday >= GEMINI_DAILY_CAP) return { ok: false, reason: "daily_cap" };
      u.credits--; self.geminiToday++; self.lastRecipe.set(uid, now);
      return { ok: true, credits: u.credits };
    },
    async refundCredit(uid: string) { const u = users.get(uid)!; u.credits++; return u.credits; },
    async recipes(uid: string, host: string, path: string) {
      return [...self.stored.entries()].filter(([k, r]) => k.startsWith(`${uid}|`) && r.host === host && r.path === path)
        .map(([, r]) => r).sort((a, b) => b.createdAt - a.createdAt);
    },
    async putRecipe(uid: string, r: StoredRecipe) { self.stored.set(`${uid}|${r.host}|${r.path}|${r.fingerprint}`, { ...r, stale: null }); },
    async markStale(uid: string, host: string, path: string, fp: string, reason: string) {
      const r = self.stored.get(`${uid}|${host}|${path}|${fp}`);
      if (r) r.stale = reason;
    },
    async codes(uid: string) { return self.shared.get(uid) ?? []; },
    async presence(uid: string) { return self.present.get(uid) ?? null; },
    async countRead(uid: string, now: number) {
      const k = `${uid}/${day(now)}`;
      const n = self.reads.get(k) ?? 0;
      if (n >= READS_PER_DAY) return false;
      self.reads.set(k, n + 1);
      return true;
    },
    async relayRead(uid: string, code: string, purpose: string, _now: number, waitMs: number) {
      const id = `${uid}/${Math.random()}`;
      self.inbox.set(id, { code, purpose });
      try {
        return await Promise.race([self.answer({ code, purpose }), new Promise<null>((r) => setTimeout(() => r(null), waitMs))]);
      } finally { self.inbox.delete(id); }
    },
    async ensureUser(uid: string, email: string) {
      if (!users.has(uid)) users.set(uid, fresh(uid, email, Date.now()));
      return { ...users.get(uid)! };
    },
    async rotateToken(uid: string, hash: string, now: number) {
      const u = users.get(uid);
      if (!u) throw new Error("no_user");
      if (u.tokenHash) tokens.delete(u.tokenHash);
      tokens.set(hash, uid);
      u.tokenHash = hash;
      u.tokenRotatedAt = now;
    },
    async userForToken(hash: string) { return tokens.get(hash) ?? null; },
    async markWelcomed(uid: string) { const u = users.get(uid); if (u) u.welcomed = true; },
    async countDownload(now: number) { const k = `downloads/${istDay(now)}`; self.reads.set(k, (self.reads.get(k) ?? 0) + 1); },
  };
  return self;
}

export async function firestoreStore(): Promise<Store> {
  const { initializeApp, getApps } = await import("firebase-admin/app");
  const { getFirestore, FieldValue } = await import("firebase-admin/firestore");
  if (!getApps().length) initializeApp({ projectId: process.env.BAUTH_PROJECT });
  const db = getFirestore();
  db.settings({ ignoreUndefinedProperties: true }); // a stray undefined optional field must never fail a write
  const userRef = (uid: string) => db.collection("users").doc(uid);
  const tokenRef = (hash: string) => db.collection("tokens").doc(hash);
  const layouts = (uid: string) => db.collection("recipes").doc(uid).collection("layouts");
  const recipeId = (host: string, path: string, fp: string) => createHash("sha256").update(`${host}|${path}|${fp}`).digest("hex").slice(0, 40);

  return {
    async ensureUser(uid, email) {
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef(uid));
        if (snap.exists) return { uid, ...(snap.data() as Omit<User, "uid">) };
        const u = fresh(uid, email, Date.now());
        const { uid: _, ...doc } = u;
        tx.create(userRef(uid), doc);
        return u;
      });
    },
    async rotateToken(uid, hash, now) {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef(uid));
        if (!snap.exists) throw new Error("no_user");
        const old = snap.get("tokenHash") as string | null;
        if (old) tx.delete(tokenRef(old));
        tx.create(tokenRef(hash), { uid, createdAt: now, lastUsedAt: null });
        tx.update(userRef(uid), { tokenHash: hash, tokenRotatedAt: now, updatedAt: FieldValue.serverTimestamp() });
      });
    },
    async markWelcomed(uid) { await userRef(uid).update({ welcomed: true }).catch(() => {}); },
    async countDownload(now) {
      const total = db.collection("stats").doc("downloads");
      const b = db.batch();
      b.set(total, { total: FieldValue.increment(1), lastAt: now }, { merge: true });
      b.set(total.collection("days").doc(istDay(now)), { count: FieldValue.increment(1) }, { merge: true });
      await b.commit();
    },
    async userForToken(hash) {
      const snap = await tokenRef(hash).get();
      return snap.exists ? (snap.get("uid") as string) : null;
    },

    async codes(uid) {
      const q = await db.collection("sessions").doc(uid).collection("codes").where("expiresAt", ">", Date.now()).get();
      return q.docs.map((d) => d.data() as SharedCode).filter((c) => !c.revoked);
    },
    async presence(uid) {
      const snap = await db.collection("presence").doc(uid).get();
      return snap.exists ? (snap.data() as Presence) : null;
    },
    async countRead(uid, now) {
      const ref = db.collection("usage").doc(uid).collection("days").doc(day(now));
      return db.runTransaction(async (tx) => {
        const n = ((await tx.get(ref)).get("reads") as number | undefined) ?? 0;
        if (n >= READS_PER_DAY) return false;
        tx.set(ref, { reads: n + 1, updatedAt: now }, { merge: true });
        return true;
      });
    },
    async debitCredit(uid, now) {
      const global = db.collection("usage").doc("_global").collection("days").doc(day(now));
      const mine = db.collection("usage").doc(uid).collection("days").doc(day(now));
      return db.runTransaction(async (tx): Promise<Debit> => {
        const [u, g] = await Promise.all([tx.get(userRef(uid)), tx.get(global)]);
        if (!u.exists) return { ok: false, reason: "no_user" };
        const credits = (u.get("credits") as number) ?? 0;
        if (credits <= 0) return { ok: false, reason: "no_credits" };
        if (now - ((u.get("lastRecipeAt") as number) ?? 0) < RECIPE_GAP_MS) return { ok: false, reason: "slow_down" };
        if (((g.get("gemini") as number) ?? 0) >= GEMINI_DAILY_CAP) return { ok: false, reason: "daily_cap" };
        tx.update(userRef(uid), { credits: credits - 1, lastRecipeAt: now });
        tx.set(global, { gemini: FieldValue.increment(1) }, { merge: true });
        tx.set(mine, { recipes: FieldValue.increment(1) }, { merge: true });
        return { ok: true, credits: credits - 1 };
      });
    },
    async refundCredit(uid) {
      await userRef(uid).update({ credits: FieldValue.increment(1) });
      return ((await userRef(uid).get()).get("credits") as number) ?? 0;
    },
    async recipes(uid, host, path) {
      const q = await layouts(uid).where("host", "==", host).where("path", "==", path).get();
      return q.docs.map((d) => d.data() as StoredRecipe).sort((a, b) => b.createdAt - a.createdAt);
    },
    async putRecipe(uid, r) { await layouts(uid).doc(recipeId(r.host, r.path, r.fingerprint)).set({ ...r, stale: null }); },
    async markStale(uid, host, path, fp, reason) {
      await layouts(uid).doc(recipeId(host, path, fp)).update({ stale: reason }).catch(() => {});
    },
    async relayRead(uid, code, purpose, now, waitMs) {
      const ref = db.collection("inbox").doc(uid).collection("requests").doc();
      await ref.create({ code, purpose, status: "open", createdAt: now, expiresAt: new Date(now + INBOX_TTL_MS) });
      try {
        return await new Promise<CaptureResult | null>((resolve, reject) => {
          const timer = setTimeout(() => { stop(); resolve(null); }, waitMs);
          const stop = ref.onSnapshot((snap) => {
            const st = snap.get("status");
            if (st === "answered" || st === "failed") {
              clearTimeout(timer); stop();
              resolve((snap.get("result") as CaptureResult) ?? { code, sites: [], error: "The extension did not return a result" });
            }
          }, (e) => { clearTimeout(timer); reject(e); });
        });
      } finally {
        await ref.delete().catch(() => {}); // cleaned text is not kept; TTL deletes it if this fails
      }
    },
  };
}
