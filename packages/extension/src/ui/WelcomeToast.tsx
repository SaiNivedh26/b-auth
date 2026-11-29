import React, { useEffect, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { GUIDE_URL } from "../hosted";

/** Shown once to new accounts right after their first sign-in: a pointer to the quick-start guide. */
export function WelcomeToast({ onClose }: { onClose: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  return (
    <div className={`welcome-toast${shown ? " welcome-toast--in" : ""}`} role="dialog" aria-label="Get started">
      <button className="welcome-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
      <div className="welcome-icon" aria-hidden="true"><BookOpen size={20} /></div>
      <div className="welcome-body">
        <p className="welcome-title">Get started with the quick steps</p>
        <p className="welcome-sub">Connect your agent, share a tab and see what your agent receives, in a few minutes.</p>
        <a className="btn-primary welcome-cta" href={GUIDE_URL} target="_blank" rel="noopener noreferrer" onClick={onClose}>Open the guide</a>
      </div>
    </div>
  );
}
