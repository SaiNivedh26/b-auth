/**
 * The side panel is a view of the background runtime: it receives state over a port and sends commands.
 * Closing the panel only closes this port; sharing, processing and the server connection carry on.
 */
import type { Policy } from "@bauth/shared";
import type { SessionView } from "./sessions";
import type { Egress } from "./recipes";
import type { AccountView } from "./hosted";

export interface PanelState {
  status: {
    paired: boolean; pairingSaved: boolean; pairError: string; live: string; warm: string;
    nano: { state: "ready" | "downloadable" | "downloading" | "unavailable"; quota?: number };
    /** Hosted mode (infra/) only. */
    hosted?: boolean; account?: AccountView | null; accountBusy?: boolean; accountError?: string;
  };
  policy: { values: Policy; source: string } | null;
  sessions: SessionView[];
  egress: Egress[];
}

let state: PanelState | null = null;
const listeners = new Set<() => void>();
let port: chrome.runtime.Port | null = null;
const tokenListeners = new Set<(token: string) => void>();
/** A newly created MCP token arrives here once (it is never part of the shared state). */
export const onToken = (f: (token: string) => void) => { tokenListeners.add(f); return () => { tokenListeners.delete(f); }; };

function connect() {
  port = chrome.runtime.connect({ name: "panel" });
  port.onMessage.addListener((m) => {
    if (m?.type === "state") { state = m; listeners.forEach((f) => f()); }
    if (m?.type === "token") tokenListeners.forEach((f) => f(String(m.token)));
  });
  port.onDisconnect.addListener(() => { port = null; setTimeout(connect, 500); }); // the worker restarted
}

/** Connects on first use (not at import), so a dev-only Chrome stub can be installed first. */
export const subscribe = (f: () => void) => { if (!port) connect(); listeners.add(f); return () => listeners.delete(f); };
export const getState = () => state;
const send = (m: Record<string, unknown>) => port?.postMessage(m);

export const pair = (code: string) => send({ type: "pair", code });
/** Asks for site access first: that prompt needs the user's click, so it is made here, in the panel. */
/** Shares the selected tabs under ONE access code. */
export async function share(tabs: { id: number; url: string; title: string; host: string }[], minutes: number) {
  await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
  send({ type: "share", tabs, minutes });
}
export const stop = (code: string) => send({ type: "stop", code });
export const extend = (code: string, minutes: number) => send({ type: "extend", code, minutes });
export const reread = (code: string, key: string) => send({ type: "reread", code, key });
export const sendLayout = (code: string, key: string) => send({ type: "sendLayout", code, key });
export const goto = (code: string, key: string) => send({ type: "goto", code, key });
export const toEnv = (code: string, handle: string, dir: string) => send({ type: "toEnv", code, handle, dir });
export const signIn = () => send({ type: "signIn" });
export const cancelSignIn = () => send({ type: "cancelSignIn" });
export const welcomed = () => send({ type: "welcomed" });
export const signOut = () => send({ type: "signOut" });
export const rotateToken = () => send({ type: "rotateToken" });
