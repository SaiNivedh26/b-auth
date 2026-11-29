import React from "react";
import { LogIn, X } from "lucide-react";
import { PairIllustration } from "../assets/PairIllustration";
import { LogoTraceLoader } from "./LogoTraceLoader";

interface Props { busy: boolean; err: string; onSignIn: () => void; onCancel: () => void }

/** Hosted mode: the first screen. One Google sign-in replaces pairing with a local server. */
export function SignInScreen({ busy, err, onSignIn, onCancel }: Props) {
  if (busy) {
    // While Google's window is open: the logo trace loops; Cancel always gets the user back here.
    return (
      <div className="pair-screen signin-busy">
        <LogoTraceLoader loading isComplete={false} size={72} className="loader-mark" ariaLabel="Signing in with Google" />
        <h1 className="pair-title">Signing in…</h1>
        <p className="pair-subtitle">Finish signing in in the Google window. If you closed it, cancel and try again.</p>
        <button className="btn-outline" onClick={onCancel} style={{ maxWidth: 200 }}>
          <X size={18} />
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="pair-screen">
      <PairIllustration className="pair-illustration" />
      <h1 className="pair-title">Sign in to B-Auth</h1>
      <p className="pair-subtitle">
        Sign in with Google to get your personal agent link. Pages are still cleaned on this device by Gemini Nano;
        new accounts get 5 cloud credits for building layout recipes.
      </p>
      {err && <p className="pair-error" role="alert">{err}</p>}
      <button className="btn-primary" onClick={onSignIn} style={{ maxWidth: 280 }}>
        <LogIn size={18} />
        {err ? "Try again" : "Sign in with Google"}
      </button>
    </div>
  );
}
