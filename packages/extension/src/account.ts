/**
 * Hosted mode: Google sign-in and the B-Auth account, in the background worker.
 *
 *   chrome.identity (the manifest's oauth2 client) -> Google access token
 *   -> Firebase Auth (web-extension build, works in an MV3 service worker) -> Firebase ID token
 *   -> POST {API}/account  (profile, 5 credits on first sign-in)   POST {API}/account/token (create/rotate MCP token)
 *
 * The MCP token is returned to the caller once and never stored by the extension.
 */
import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  initializeAuth, indexedDBLocalPersistence, GoogleAuthProvider, signInWithCredential, signOut as fbSignOut, type Auth,
} from "firebase/auth/web-extension";
import { firebaseConfig } from "./firebase.config";
import { API_URL, type AccountView } from "./hosted";

let auth: Auth | null = null;
function getAuthOnce(): Auth {
  if (auth) return auth;
  // A named app, separate from the cloud door's: no App Check here, the service verifies the ID token itself.
  const app: FirebaseApp = getApps().find((a) => a.name === "account") ?? initializeApp(firebaseConfig, "account");
  auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  return auth;
}

/** Resolves once Firebase has restored a saved sign-in (or found none). */
export async function restored(): Promise<boolean> {
  const a = getAuthOnce();
  await a.authStateReady();
  return !!a.currentUser;
}

function googleAccessToken(interactive: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive, scopes: ["openid", "email", "profile"] }, (r: any) => {
      const err = chrome.runtime.lastError;
      const token = typeof r === "string" ? r : r?.token;
      if (err || !token) {
        const m = String(err?.message ?? "");
        // Closing the Google window or declining: a clear, retryable message instead of Chrome's raw text.
        reject(new Error(/did not approve|cancel|closed|not signed in|user interaction/i.test(m) || !m
          ? "Sign-in was cancelled. You can try again." : m));
      }
      else resolve(token);
    });
  });
}

export async function signIn(): Promise<void> {
  const accessToken = await googleAccessToken(true);
  await signInWithCredential(getAuthOnce(), GoogleAuthProvider.credential(null, accessToken));
}

export async function signOut(): Promise<void> {
  const a = getAuthOnce();
  try {
    const t = await googleAccessToken(false);
    await new Promise<void>((r) => chrome.identity.removeCachedAuthToken({ token: t }, () => r()));
  } catch { /* nothing cached */ }
  await fbSignOut(a);
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const u = getAuthOnce().currentUser;
  if (!u) throw new Error("Not signed in");
  const headers: Record<string, string> = { authorization: `Bearer ${await u.getIdToken()}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${API_URL}${path}`, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (path.startsWith("/recipe") && !r.ok) {
    const e = await r.json().catch(() => ({} as any));
    // Messages chosen so the recipe queue's retry rule (429/503 = try again later) does the right thing.
    if (r.status === 402) throw Object.assign(new Error("No cloud credits left: this page stays on the on-device path"), { credits: 0 });
    if (r.status === 429) throw new Error("429 rate limited: one recipe every 8 seconds");
    if (r.status === 503) throw new Error("503 daily cloud limit reached; try again tomorrow");
    throw Object.assign(new Error(String(e?.error ?? `B-Auth service error (${r.status})`)), { credits: e?.credits });
  }
  if (r.status === 429) throw new Error("Please wait a few seconds before creating another token.");
  if (r.status === 401) throw new Error("The B-Auth service did not accept this Google account.");
  if (!r.ok) throw new Error(`B-Auth service error (${r.status})`);
  return r.json() as Promise<T>;
}

export const fetchAccount = () => call<AccountView>("/account");
/** The welcome tips were shown, so this account is no longer treated as new (stored in Firestore). */
export const markWelcomed = () => call<{ ok: true }>("/account/welcomed");
export const rotateToken = () => call<AccountView & { token: string }>("/account/token");
/** The signed-in Firebase user ID (hosted mode), or null. */
export async function currentUid(): Promise<string | null> { return (await restored()) ? getAuthOnce().currentUser!.uid : null; }

// ---- cloud recipes (hosted): the service checks the layout again, takes 1 credit and calls Gemini ----
import type { VerifiedSkeleton } from "@bauth/pipeline";
import type { RecipeMsg, RecipeReply } from "./recipe-remote";

export interface HostedRecipe { text: string; model: string; ms: number; bytesSent: number; fingerprint: string; credits: number }
export const requestRecipe = (v: VerifiedSkeleton) => call<HostedRecipe>("/recipe", { skeleton: v });

/** The recipe store adapter for hosted mode: this user's recipes only. The service stores new recipes itself. */
export async function recipeRpc(m: RecipeMsg): Promise<RecipeReply> {
  if (m.type === "recipe_get") {
    const r = await call<Omit<RecipeReply, "type" | "id">>("/recipe/get", { host: m.host, path: m.path, fingerprint: m.fingerprint });
    return { type: "recipe_result", id: "", ...r };
  }
  if (m.type === "recipe_stale") await call("/recipe/stale", { host: m.host, path: m.path, fingerprint: m.fingerprint, reason: m.reason });
  return { type: "recipe_result", id: "", ok: true };
}
