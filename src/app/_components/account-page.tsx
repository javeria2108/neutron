"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import AccountForm from "./account-form";

export default function AccountPage({ signup }: { signup: boolean }) {
  const router = useRouter();
  return <main className="account-page">
    <header><Link href="/" className="account-brand"><i aria-hidden="true" />Neutron</Link>
      <Link href="/studio">Continue as guest</Link></header>
    <section className="account-card" aria-labelledby="account-title">
      <h1 id="account-title">{signup ? "Create your Neutron account" : "Sign in to Neutron"}</h1>
      <p className="account-intro">Save your architecture designs and conversations, and reopen them across browsers.</p>
      <AccountForm signup={signup} complete={() => router.replace("/studio")} />
    </section>
  </main>;
}
