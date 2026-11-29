import React from "react";
import { OutOfCreditsBody } from "./OutOfCredits";

interface Props {
  paired: boolean;
  reconnecting: boolean;
  /** Hosted mode: show the account instead of the bridge. */
  hostedLabel?: string;
  /** Hosted mode, 0 credits: the pill turns amber and hovering it explains what that means. */
  outOfCredits?: boolean;
}

export function Header({ paired, reconnecting, hostedLabel, outOfCredits }: Props) {
  const logoUrl = typeof chrome !== "undefined" && chrome.runtime?.getURL ? chrome.runtime.getURL("icons/logo-full.png") : "icons/logo-full.png";
  const [cls, label] = hostedLabel !== undefined
    ? [paired ? "status-pill--connected" : "status-pill--disconnected", hostedLabel]
    : paired
    ? ["status-pill--connected", "Bridge Connected"]
    : reconnecting
      ? ["status-pill--reconnecting", "Reconnecting…"]
      : ["status-pill--disconnected", "Not Paired"];
  return (
    <header className="header">
      <img src={logoUrl} alt="B-Auth" className="header-logo" />
      <div className="header-actions">
        {outOfCredits ? (
          <span className="credit-hover" tabIndex={0} aria-describedby="ooc-card">
            <span className="status-pill status-pill--reconnecting" role="status"><span className="dot" />{label}</span>
            <span className="ooc-card glass" id="ooc-card" role="tooltip"><OutOfCreditsBody /></span>
          </span>
        ) : (
          <span className={`status-pill ${cls}`} role="status">
            <span className="dot" />
            {label}
          </span>
        )}
      </div>
    </header>
  );
}
