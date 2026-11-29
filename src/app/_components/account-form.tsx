"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword, GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup } from "firebase/auth";
import { accountErrorMessage, projectAuth, projectsConfigured } from "@/adapters/firebase-projects";
import "./account.css";

export default function AccountForm({ signup, complete, switchMode }: {
  signup: boolean; complete: () => void; switchMode?: () => void;
}) {
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [status, setStatus] = useState("");

  async function authenticate(method: "email" | "google", fields?: FormData) {
    setBusy(method);
    setStatus("");
    try {
      const auth = projectAuth();
      if (!auth) throw new Error("Firebase Authentication is not configured.");
      if (method === "google") {
        await signInWithPopup(auth, new GoogleAuthProvider());
      } else {
        const action = signup ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
        await action(auth, String(fields?.get("email")).trim(), String(fields?.get("password")));
      }
      complete();
    } catch (error) {
      setStatus(accountErrorMessage(error, signup));
    } finally {
      setBusy(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    void authenticate("email", new FormData(event.currentTarget));
  }

  const alternate = signup ? "Sign in" : "Sign up";
  return <>
    {projectsConfigured ? <>
      <button className="google-action" type="button" disabled={!!busy} onClick={() => void authenticate("google")}>
        {busy === "google" ? "Opening Google…" : "Continue with Google"}
      </button>
      <div className="account-divider"><span>or use email</span></div>
      <form className="account-form" onSubmit={submit}>
        <label>Email <input name="email" type="email" autoComplete="email" required /></label>
        <label>Password <input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} required
          minLength={signup ? 6 : undefined} /></label>
        <button disabled={!!busy} className="primary-action" type="submit">{busy === "email" ? "Working…" : signup ? "Create account" : "Sign in"}</button>
      </form>
    </> : <p>Account access is unavailable on this deployment. Guest access is available.</p>}
    <p className="account-switch">{signup ? "Already have an account? " : "New to Neutron? "}
      {switchMode
        ? <button type="button" disabled={!!busy} onClick={switchMode}>{alternate}</button>
        : <Link href={signup ? "/sign-in" : "/sign-up"}>{alternate}</Link>}
    </p>
    {status && <p className="account-error" role="status">{status}</p>}
  </>;
}
