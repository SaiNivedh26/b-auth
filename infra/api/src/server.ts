/**
 * B-Auth hosted service (Cloud Run, scale to zero).
 *   GET  /health          liveness
 *   POST /account         signed-in extension: profile (created with 5 credits on first sign-in)
 *   POST /account/token   signed-in extension: create or rotate the MCP token (returned once, stored as SHA-256)
 *   POST /mcp             agents: MCP Streamable HTTP with the user's MCP token (bauth_read, bauth_list, bauth_status)
 *   POST /recipe, /recipe/get, /recipe/stale   signed-in extension: cloud recipes (1 credit per Gemini call), per user
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AuthError, bearer, hashToken, newMcpToken, type VerifyIdToken } from "./auth";
import { mcpHandler } from "./mcp";
import { recipeHandlers, type Generate } from "./recipe";
import type { Store, User } from "./store";

const VERSION = process.env.K_REVISION ?? "local";
/** Only the B-Auth extension may call /account from a browser (its ID is fixed by the manifest key). */
export const EXTENSION_ORIGIN = "chrome-extension://apgoefkcmnggjfgkijbkohlahoeklkec";
const ROTATE_EVERY_MS = 10_000;
/** Where the demo zip really lives (Firebase Hosting); /bauth-demo.zip on that site is rewritten here to be counted. */
export const DOWNLOAD_FILE = "https://bauth-demo.web.app/files/bauth-demo.zip";
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python-requests|headless/i;

export interface Deps { store: Store; verify: VerifyIdToken; now?: () => number; readWaitMs?: number; generate?: () => Promise<Generate> }
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, max = 128 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error("too_large"); chunks.push(c as Buffer); }
  return n ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

/** The public base URL as the caller reached it (the free run.app URL; Cloud Run terminates TLS). */
function baseUrl(req: IncomingMessage) {
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost");
  const proto = String(req.headers["x-forwarded-proto"] ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https")).split(",")[0];
  return `${proto}://${host}`;
}

const view = (u: User, req: IncomingMessage) => ({
  isNew: u.welcomed === false, // new sign-up that has not seen the welcome tips (older accounts have no flag)
  email: u.email, plan: u.plan, credits: u.credits, hasToken: !!u.tokenHash, mcpUrl: `${baseUrl(req)}/mcp`,
});

export function createApp({ store, verify, now = Date.now, readWaitMs, generate }: Deps) {
  const mcp = mcpHandler(store, now, readWaitMs);
  const recipe = recipeHandlers(store, generate ?? (() => Promise.reject(new Error("no model configured"))), now);
  const withBody = (f: (uid: string, body: unknown) => Promise<{ status: number; body: unknown }>): Handler => async (req, res) => {
    const u = await signedIn(req);
    let b: unknown;
    try { b = await readJson(req); } catch { return json(res, 400, { error: "bad_request" }); }
    const r = await f(u.uid, b);
    json(res, r.status, r.body);
  };
  async function signedIn(req: IncomingMessage) {
    const t = bearer(req);
    if (!t) throw new AuthError("missing_token");
    const id = await verify(t);
    const u = await store.ensureUser(id.uid, id.email);
    if (u.disabled) throw new AuthError("disabled");
    return u;
  }

  const routes: Record<string, Handler> = {
    "GET /health": (_req, res) => json(res, 200, { ok: true, service: "bauth-api", revision: VERSION }),
    // Demo download: count it (people only, never fails the download), then hand over the file.
    "GET /bauth-demo.zip": async (req, res) => {
      if (!BOT.test(String(req.headers["user-agent"] ?? ""))) await store.countDownload(now()).catch(() => {});
      res.writeHead(302, { location: DOWNLOAD_FILE, "cache-control": "no-store" });
      res.end();
    },
    // Stateless MCP: no sessions, so GET (server-sent stream) and DELETE (end session) are not offered.
    "POST /mcp": mcp,
    "GET /mcp": (_req, res) => { res.writeHead(405, { allow: "POST" }); res.end(); },
    "DELETE /mcp": (_req, res) => { res.writeHead(405, { allow: "POST" }); res.end(); },
    "POST /recipe": withBody(recipe.build),
    "POST /recipe/get": withBody(recipe.get),
    "POST /recipe/stale": withBody(recipe.stale),
    "POST /account": async (req, res) => json(res, 200, view(await signedIn(req), req)),
    "POST /account/welcomed": async (req, res) => { const u = await signedIn(req); await store.markWelcomed(u.uid); json(res, 200, { ok: true }); },
    "POST /account/token": async (req, res) => {
      const u = await signedIn(req);
      if (u.tokenRotatedAt && now() - u.tokenRotatedAt < ROTATE_EVERY_MS) return json(res, 429, { error: "slow_down" });
      const token = newMcpToken();
      await store.rotateToken(u.uid, hashToken(token), now());
      json(res, 200, { ...view({ ...u, tokenHash: "x" }, req), token });
    },
  };

  return createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const origin = req.headers.origin;
    if (origin === EXTENSION_ORIGIN) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
    }
    if (req.method === "OPTIONS") {
      if (origin !== EXTENSION_ORIGIN) return json(res, 403, { error: "origin" });
      res.writeHead(204, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "3600" });
      return res.end();
    }
    const handler = routes[`${req.method} ${path}`];
    try {
      if (handler) await handler(req, res);
      else json(res, 404, { error: "not_found" });
    } catch (e) {
      if (e instanceof AuthError) return json(res, 401, { error: e.message });
      // Never echo request data, tokens or internals back; log only the error kind.
      console.error(JSON.stringify({ severity: "ERROR", message: "unhandled", kind: (e as Error)?.name }));
      if (!res.headersSent) json(res, 500, { error: "internal" });
    }
  });
}
