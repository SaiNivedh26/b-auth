// Bundles door-node-check.ts for Node and runs it. Needs APPCHECK_TOKEN_FILE (see door-node-check.ts).
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";

const out = join(tmpdir(), `bauth-door-check-${process.pid}.mjs`);
await build({
  entryPoints: [fileURLToPath(new URL("./door-node-check.ts", import.meta.url))],
  bundle: true, platform: "node", format: "esm", target: "node20", outfile: out, logLevel: "warning",
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
try { await import("file://" + out.replace(/\\/g, "/")); } finally { setTimeout(() => rmSync(out, { force: true }), 0); }
