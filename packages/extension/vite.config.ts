import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";

// Hosted build (infra/): `vite build --mode hosted` -> infra/extension/. Public identifiers only, no secrets.
const HOSTED_API = process.env.BAUTH_API ?? "https://bauth-api-zy5pdzdw3a-uc.a.run.app";
const OAUTH_CLIENT_ID = /EXT_OAUTH_CLIENT_ID="([^"]+)"/.exec(readFileSync(resolve(__dirname, "../../infra/scripts/common.sh"), "utf8"))?.[1] ?? "";

/** The hosted manifest: Google sign-in (identity + oauth2) and the B-Auth service in host permissions and CSP. */
function hostedManifest(outDir: string): Plugin {
  return {
    name: "bauth-hosted-manifest",
    apply: "build",
    closeBundle() {
      const p = resolve(outDir, "manifest.json");
      const m = JSON.parse(readFileSync(p, "utf8"));
      m.name = "B-Auth";
      m.permissions = [...new Set([...m.permissions, "identity"])];
      m.oauth2 = { client_id: OAUTH_CLIENT_ID, scopes: ["openid", "email", "profile"] };
      m.host_permissions = [`${HOSTED_API}/*`];
      m.content_security_policy.extension_pages =
        `script-src 'self'; object-src 'self'; connect-src 'self' ${HOSTED_API} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://firebasevertexai.googleapis.com`;
      writeFileSync(p, JSON.stringify(m, null, 2));
    },
  };
}

export default defineConfig(({ mode }) => {
  const hosted = mode === "hosted";
  if (hosted && !OAUTH_CLIENT_ID) throw new Error("EXT_OAUTH_CLIENT_ID missing in infra/scripts/common.sh");
  const outDir = hosted ? "../../infra/extension" : "dist";
  return {
  plugins: [react(), ...(hosted ? [hostedManifest(resolve(__dirname, outDir))] : [])],
  define: { __BAUTH_HOSTED__: JSON.stringify(hosted), __BAUTH_API__: JSON.stringify(hosted ? HOSTED_API : "") },
  // Dev preview (npm run dev, then /sidepanel.html?mock=1): never serve credentials, even on localhost.
  server: {
    port: 5180,
    strictPort: true,
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/cred.json", "**/*service-account*.json", "**/.appcheck-test-token.json", "**/PAIRING_CODE.txt"] },
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: { sidepanel: resolve(__dirname, "sidepanel.html"), offscreen: resolve(__dirname, "offscreen.html"), background: resolve(__dirname, "src/background.ts") },
      output: { entryFileNames: (c) => (c.name === "background" ? "background.js" : "assets/[name]-[hash].js") },
    },
  },
};
});
