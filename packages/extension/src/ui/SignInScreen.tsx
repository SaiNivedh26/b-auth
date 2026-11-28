import React from "react";
import { LogIn } from "lucide-react";
import { PairIllustration } from "../assets/PairIllustration";

interface Props { busy: boolean; err: string; onSignIn: () => void }

/** Hosted mode: the first screen. One Google sign-in replaces pairing with a local server. */
export function SignInScreen({ busy, err, onSignIn }: Props) {
  return (
    <div className="pair-screen">
      <PairIllustration className="pair-illustration" />
      <h1 className="pair-title">Sign in to B-Auth</h1>
      <p className="pair-subtitle">
        Sign in with Google to get your personal agent link. Pages are still cleaned on this device by Gemini Nano;
        new accounts get 20 cloud credits for building layout recipes.
      </p>
      {err && <p className="pair-error" role="alert">{err}</p>}
      <button className="btn-primary" onClick={onSignIn} disabled={busy} style={{ maxWidth: 280 }}>
        <LogIn size={18} />
        {busy ? "Signing in…" : "Sign in with Google"}
      </button>
    </div>
  );
}
