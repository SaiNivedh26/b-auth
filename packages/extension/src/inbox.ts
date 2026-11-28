/**
 * Hosted mode relay, in the offscreen document (Firestore needs a page context).
 *
 *   inbox/{uid}/requests/{id}   the B-Auth service puts an agent's read here ({code, purpose}, status "open");
 *                               this listener asks the background worker for the existing answerRead() and writes the
 *                               cleaned result back once. The service deletes the doc right after (TTL backstop).
 *   sessions/{uid}/codes/{id}   the live share codes: host and title only, never page content (bauth_list).
 *   presence/{uid}              last seen + Nano ready, refreshed every 5 minutes (bauth_status).
 *
 * The signed-in user comes from Firebase Auth's IndexedDB persistence, shared with the background worker's sign-in.
 */
import { initializeApp, getApps } from "firebase/app";
import { initializeAuth, indexedDBLocalPersistence, onAuthStateChanged } from "firebase/auth/web-extension";
import {
  getFirestore, collection, query, where, onSnapshot, updateDoc, setDoc, deleteDoc, doc, getDocs, type Firestore, type Unsubscribe,
} from "firebase/firestore";
import type { CaptureResult } from "@bauth/shared";
import { firebaseConfig } from "./firebase.config";

export interface CodeDoc { code: string; tabs: { host: string; title: string }[]; expiresAt: number; revoked: boolean; pages: number }

/** Firestore keeps documents under 1 MiB; leave room for the other fields. */
const MAX_RESULT_BYTES = 900_000;
const PRESENCE_EVERY_MS = 5 * 60_000;
const codeId = (code: string) => code.trim().toLowerCase().replace(/[^a-z0-9]/g, "-");

let db: Firestore | null = null;
let uid: string | null = null;
let stopInbox: Unsubscribe | null = null;
let presenceTimer: ReturnType<typeof setInterval> | undefined;
let nanoReady = false;
let pendingCodes: CodeDoc[] | null = null;
const answered = new Set<string>();

async function presence() {
  if (!db || !uid) return;
  await setDoc(doc(db, "presence", uid), { seenAt: Date.now(), nanoReady }).catch(() => {});
}

async function answer(id: string, code: string, purpose: string) {
  if (!db || !uid || answered.has(id)) return;
  answered.add(id);
  const ref = doc(db, "inbox", uid, "requests", id);
  let result: CaptureResult;
  try {
    const r = await chrome.runtime.sendMessage({ target: "background", type: "inboxRead", code, purpose });
    result = r?.result ?? { code, sites: [], error: r?.error ?? "The extension could not read this code" };
  } catch (e: any) {
    result = { code, sites: [], error: String(e?.message ?? e) };
  }
  // Drop undefined fields (Firestore rejects them) and keep the doc under the size limit.
  let clean = JSON.parse(JSON.stringify(result)) as CaptureResult;
  if (new Blob([JSON.stringify(clean)]).size > MAX_RESULT_BYTES) {
    clean = { code, sites: [], error: "RESULT_TOO_LARGE: the shared pages are too large for one read; share fewer pages" };
  }
  await updateDoc(ref, { status: clean.error ? "failed" : "answered", result: clean, answeredAt: Date.now() }).catch((e) => {
    console.warn("[bauth] inbox answer failed", e?.code ?? e);
  });
  setTimeout(() => answered.delete(id), 15 * 60_000);
}

/** Mirrors the live share codes to Firestore: writes changed ones, deletes the rest. */
export async function syncCodes(codes: CodeDoc[]) {
  if (!db || !uid) { pendingCodes = codes; return; }
  const col = collection(db, "sessions", uid, "codes");
  const want = new Map(codes.map((c) => [codeId(c.code), c]));
  const have = await getDocs(col).catch(() => null);
  for (const d of have?.docs ?? []) {
    if (!want.has(d.id)) await deleteDoc(d.ref).catch(() => {});
    else if (JSON.stringify(d.data()) === JSON.stringify(want.get(d.id))) want.delete(d.id);
  }
  for (const [id, c] of want) await setDoc(doc(col, id), c).catch(() => {});
}

export function setNanoReady(ready: boolean) {
  if (ready === nanoReady) return;
  nanoReady = ready;
  void presence();
}

/** Starts (once) following the signed-in user: listen to their inbox while signed in, stop on sign-out. */
let started = false;
export function startInbox() {
  if (started) return;
  started = true;
  const app = getApps().find((a) => a.name === "account") ?? initializeApp(firebaseConfig, "account");
  const auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  db = getFirestore(app);
  onAuthStateChanged(auth, (user) => {
    stopInbox?.(); stopInbox = null;
    clearInterval(presenceTimer);
    uid = user?.uid ?? null;
    if (!uid || !db) return;
    const open = query(collection(db, "inbox", uid, "requests"), where("status", "==", "open"));
    stopInbox = onSnapshot(open, (snap) => {
      snap.docChanges().forEach((ch) => {
        if (ch.type !== "added") return;
        const d = ch.doc.data();
        void answer(ch.doc.id, String(d.code ?? ""), String(d.purpose ?? ""));
      });
    }, (e) => console.warn("[bauth] inbox listener stopped", e?.code ?? e));
    void presence();
    presenceTimer = setInterval(() => void presence(), PRESENCE_EVERY_MS);
    if (pendingCodes) { const c = pendingCodes; pendingCodes = null; void syncCodes(c); }
  });
}
