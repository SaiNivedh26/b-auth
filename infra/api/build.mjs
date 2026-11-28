// Bundles the service (and the shared @bauth/pipeline code it reuses) into dist/server.js.
// Runtime dependencies that should not be bundled are listed in RUNTIME and installed in the container.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const RUNTIME = ["firebase-admin", "firebase"]; // installed in the container, not bundled
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url)));

await build({
  entryPoints: [new URL("./src/main.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: "dist/server.js",
  external: RUNTIME,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: "warning",
});

// The container installs only the runtime dependencies, pinned to the versions in package.json.
mkdirSync("dist", { recursive: true });
const deps = Object.fromEntries(RUNTIME.map((d) => [d, pkg.dependencies?.[d] ?? "latest"]));
writeFileSync("dist/package.json", JSON.stringify({ name: "bauth-api", private: true, type: "module", dependencies: deps }, null, 2));
console.log("built dist/server.js");
