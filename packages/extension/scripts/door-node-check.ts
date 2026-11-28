// Live check of the self-hosted cloud door, outside Chrome: the real cloud-door.ts + firebase.ts (App Check custom
// provider) + egress guard, run in Node. The App Check token is read from APPCHECK_TOKEN_FILE, minted by the
// self-hosted server's own code (mcp-server/bauth_mcp/appcheck.py). Prints only the outcome, never the token.
//   build + run: node scripts/door-node-check.mjs
import { readFileSync } from "node:fs";
import { buildSkeleton, verifySkeleton, isVerified, rawStrings, parseRecipe, type RawNode, type VerifiedSkeleton } from "@bauth/pipeline";
import { requestRecipe } from "../src/cloud-door";
import { setAppCheckTokenSource } from "../src/firebase";

const tok = JSON.parse(readFileSync(process.env.APPCHECK_TOKEN_FILE!, "utf8")) as { token: string; expireTimeMillis: number };
setAppCheckTokenSource(async () => tok);

// A small layout with real-looking values: only the verified skeleton may reach Gemini.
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
const v = verifySkeleton(skel, [...rawStrings(tree), url], G);
if (!isVerified(v)) { console.log("guard rejected the fixture:", (v as any).reason); process.exit(1); }

try {
  const r = await requestRecipe(v as VerifiedSkeleton, ["gemini-3.5-flash", "gemini-3.5-flash-lite"]);
  const p = parseRecipe(r.text, skel);
  console.log(`self-hosted door: OK, model ${r.model}, ${r.ms} ms, ${r.bytesSent} bytes sent, ` +
    (p.ok ? `${p.recipe.regions.length} rules` : `unparsable (${p.reason})`));
  process.exit(p.ok ? 0 : 1);
} catch (e: any) {
  console.log("self-hosted door: FAILED:", String(e?.message ?? e).slice(0, 300));
  process.exit(1);
}
