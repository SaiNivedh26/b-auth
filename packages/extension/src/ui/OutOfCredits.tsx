import React, { useEffect, useState } from "react";
import { HeartHandshake, X } from "lucide-react";
import { CONTACT_URL } from "../hosted";

/** The message shown when an account has no cloud credits left (bottom pop-up and the header pill's hover card). */
export function OutOfCreditsBody() {
  return (
    <>
      <p className="ooc-title">Thanks for trying B-Auth!</p>
      <p className="ooc-text">
        You've used all your cloud credits. Pages are now cleaned fully on-device by Gemini Nano; new page layouts
        won't get a cloud recipe, so some page structure may not be kept.
      </p>
      <p className="ooc-text">
        Need more credits? <a className="ooc-link" href={CONTACT_URL} target="_blank" rel="noopener noreferrer">Contact us</a>
      </p>
    </>
  );
}

/** Glass pop-up that rises from the bottom when the credit balance is 0. */
export function OutOfCreditsToast({ onClose }: { onClose: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  return (
    <div className={`ooc-toast glass${shown ? " ooc-toast--in" : ""}`} role="status" aria-live="polite">
      <button className="welcome-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
      <div className="ooc-icon" aria-hidden="true"><HeartHandshake size={20} /></div>
      <div className="ooc-body"><OutOfCreditsBody /></div>
    </div>
  );
}
