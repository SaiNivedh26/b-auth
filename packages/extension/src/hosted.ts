/**
 * Hosted mode (infra/, the B-Auth cloud service) vs self-hosted (local bridge server). Chosen at build time:
 *   npm run build          -> self-hosted (dist/)
 *   npm run build:hosted   -> hosted (infra/extension/), see vite.config.ts
 * Nothing here is secret: the API URL and the OAuth client ID are public identifiers.
 */
declare const __BAUTH_HOSTED__: boolean;
declare const __BAUTH_API__: string;

export const HOSTED: boolean = typeof __BAUTH_HOSTED__ !== "undefined" && __BAUTH_HOSTED__;
export const API_URL: string = typeof __BAUTH_API__ !== "undefined" ? __BAUTH_API__ : "";

/** What the panel shows about the signed-in account (never the MCP token). */
export interface AccountView {
  email: string;
  plan: string;
  credits: number;
  hasToken: boolean;
  mcpUrl: string;
}
