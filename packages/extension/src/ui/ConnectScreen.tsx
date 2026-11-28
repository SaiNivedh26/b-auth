import React, { useEffect, useState } from "react";
import { Plug, Copy, KeyRound, RefreshCw, LogOut, Coins } from "lucide-react";
import type { AccountView } from "../hosted";
import * as P from "../panel-client";

interface Props { account: AccountView; busy: boolean; err: string; copied: string; onCopy: (t: string) => void }

type Agent = "claude" | "opencode" | "cursor";
const PLACEHOLDER = "<your B-Auth token>";

function config(agent: Agent, url: string, token: string) {
  const auth = `Bearer ${token}`;
  if (agent === "claude") return `claude mcp add --transport http bauth ${url} --header "Authorization: ${auth}"`;
  if (agent === "opencode") return JSON.stringify({ mcp: { bauth: { type: "remote", url, headers: { Authorization: auth } } } }, null, 2);
  return JSON.stringify({ mcpServers: { bauth: { url, headers: { Authorization: auth } } } }, null, 2);
}
const where: Record<Agent, string> = {
  claude: "Run in a terminal:",
  opencode: "Add to opencode.json:",
  cursor: "Add to ~/.cursor/mcp.json:",
};

/** Hosted mode: the agent's MCP URL and token, with copy-paste config for common agents. */
export function ConnectScreen({ account, busy, err, copied, onCopy }: Props) {
  // The token exists only in this component, only after it was just created; it is never shown again.
  const [token, setToken] = useState("");
  const [agent, setAgent] = useState<Agent>("claude");
  useEffect(() => P.onToken(setToken), []);
  const snippet = config(agent, account.mcpUrl, token || PLACEHOLDER);

  return (
    <>
      <div className="section-header">
        <Plug size={20} />
        <h2 className="page-heading">Connect your agent</h2>
      </div>

      <div className="card">
        <div className="status-rows">
          <div className="status-row">
            <LogOut size={20} className="status-row-icon" />
            <span className="status-row-label">Signed in</span>
            <span className="status-row-value">{account.email}</span>
          </div>
          <div className="status-row">
            <Coins size={20} className="status-row-icon" />
            <span className="status-row-label">Cloud credits</span>
            <span className="status-row-value status-row-value--ok">{account.credits}</span>
          </div>
        </div>
        <p className="page-subtext">1 credit = 1 cloud recipe for a new page layout. Agent reads and on-device cleaning are free.</p>
      </div>

      <div className="card">
        <span className="section-title-lg">MCP URL</span>
        <button className="pair-cmd-chip connect-chip" onClick={() => onCopy(account.mcpUrl)} aria-label="Copy the MCP URL">
          <span>{copied === account.mcpUrl ? "Copied!" : account.mcpUrl}</span>
          <Copy size={14} />
        </button>

        <span className="section-title-lg">Token</span>
        {token ? (
          <>
            <button className="pair-cmd-chip connect-chip" onClick={() => onCopy(token)} aria-label="Copy the token">
              <span className="connect-token">{copied === token ? "Copied!" : token}</span>
              <Copy size={14} />
            </button>
            <p className="page-subtext">Copy it now: it is shown only once. B-Auth stores only a fingerprint of it.</p>
          </>
        ) : (
          <p className="page-subtext">
            {account.hasToken ? "A token exists but is not shown again. Create a new one to see it; the old one stops working." : "No token yet."}
          </p>
        )}
        <button className="btn-outline" onClick={P.rotateToken} disabled={busy}>
          {account.hasToken ? <RefreshCw size={18} /> : <KeyRound size={18} />}
          {busy ? "Working…" : account.hasToken ? "Create a new token" : "Create token"}
        </button>
        {err && <p className="pair-error" role="alert">{err}</p>}
      </div>

      <div className="card">
        <div className="row row--wrap" role="tablist" aria-label="Agent">
          {(["claude", "opencode", "cursor"] as Agent[]).map((a) => (
            <button key={a} role="tab" aria-selected={agent === a} className={`btn-ghost-sm${agent === a ? " connect-tab--active" : ""}`} onClick={() => setAgent(a)}>
              {{ claude: "Claude Code", opencode: "OpenCode", cursor: "Cursor" }[a]}
            </button>
          ))}
        </div>
        <p className="page-subtext">{where[agent]}</p>
        <pre className="connect-snippet">{snippet}</pre>
        <button className="btn-outline" onClick={() => onCopy(snippet)} disabled={!token}>
          <Copy size={18} />
          {copied === snippet ? "Copied!" : token ? "Copy config" : "Create a token to copy the config"}
        </button>
      </div>

      <button className="btn-link" onClick={P.signOut} disabled={busy}>Sign out</button>
    </>
  );
}
