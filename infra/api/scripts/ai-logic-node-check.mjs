// Spike: does Firebase AI Logic (firebase/ai, Vertex AI backend) with App Check run in Node?
// Reads a freshly minted App Check token from APPCHECK_TOKEN_FILE and the public web config from the extension.
// Prints only the outcome; never the token or the key.
import { readFileSync } from "node:fs";
import { initializeApp } from "firebase/app";
import { initializeAppCheck, CustomProvider } from "firebase/app-check";
import { getAI, getGenerativeModel, AgentPlatformBackend, InferenceMode } from "firebase/ai";

const cfgSrc = readFileSync(new URL("../../../packages/extension/src/firebase.config.ts", import.meta.url), "utf8");
const pick = (k) => new RegExp(`${k}: "([^"]*)"`).exec(cfgSrc)?.[1];
const config = { apiKey: pick("apiKey"), authDomain: pick("authDomain"), projectId: pick("projectId"), appId: pick("appId") };
const token = readFileSync(process.env.APPCHECK_TOKEN_FILE, "utf8").trim();

const app = initializeApp(config);
initializeAppCheck(app, {
  provider: new CustomProvider({ getToken: async () => ({ token, expireTimeMillis: Date.now() + 240_000 }) }),
  isTokenAutoRefreshEnabled: false,
});
const ai = getAI(app, { backend: new AgentPlatformBackend("global") });
const m = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model: "gemini-3.5-flash-lite", generationConfig: { maxOutputTokens: 5 } } });
try {
  const r = await m.generateContent("Say ok");
  console.log("firebase/ai in Node: OK, reply =", JSON.stringify(r.response.text()));
} catch (e) {
  console.log("firebase/ai in Node: FAILED:", String(e?.message ?? e).slice(0, 300));
}
process.exit(0);
