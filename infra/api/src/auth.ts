/**
 * Who is calling. The extension sends its Firebase ID token (Google sign-in); agents (Phase 3) send their MCP token.
 */
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";

export interface Identity { uid: string; email: string }
export type VerifyIdToken = (idToken: string) => Promise<Identity>;

export class AuthError extends Error { name = "AuthError"; }

export function bearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization ?? "";
  const m = /^Bearer ([A-Za-z0-9._\-]{20,4096})$/.exec(h);
  return m ? m[1] : null;
}

/** Verifies Firebase ID tokens with the Admin SDK (checks signature, expiry, audience = this project). */
export async function firebaseVerifier(): Promise<VerifyIdToken> {
  const { initializeApp, getApps } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  if (!getApps().length) initializeApp({ projectId: process.env.BAUTH_PROJECT });
  const auth = getAuth();
  return async (idToken) => {
    let t;
    // No revocation check: it needs an extra Firebase Auth admin role; ID tokens expire within an hour anyway.
    try { t = await auth.verifyIdToken(idToken); }
    catch (e: any) { console.warn(JSON.stringify({ severity: "WARNING", message: "id_token_rejected", code: e?.code ?? e?.name })); throw new AuthError("invalid_id_token"); }
    if (t.firebase?.sign_in_provider !== "google.com" || !t.email || t.email_verified === false) {
      console.warn(JSON.stringify({ severity: "WARNING", message: "id_token_not_google", provider: t.firebase?.sign_in_provider, verified: t.email_verified }));
      throw new AuthError("google_account_required");
    }
    return { uid: t.uid, email: t.email };
  };
}

/** A new MCP token: 32 random bytes. Only its SHA-256 is stored; the token itself is shown to the user once. */
export function newMcpToken(): string { return "bauth_" + randomBytes(32).toString("base64url"); }
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
