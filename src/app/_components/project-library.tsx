"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { listCloudProjects, projectAuth, projectsConfigured, saveCloudProject } from "@/adapters/firebase-projects";
import { listLocalProjects, saveLocalProject } from "@/adapters/local-projects";
import { projectSizeLimit, readProject, writeProject, type Project } from "@/application/projects";

export default function ProjectLibrary({ snapshot, open, title, rename, newProject }: {
  snapshot: () => Project; open: (project: Project) => void; title: string;
  rename: (title: string) => void; newProject: () => void;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [cloud, setCloud] = useState<Project[]>([]);
  const [local, setLocal] = useState<Project[]>(() => {
    try { return listLocalProjects(); } catch { return []; }
  });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState(false);
  const [tab, setTab] = useState<"projects" | "account">(() =>
    new URLSearchParams(window.location.search).get("account") === "signin" ? "account" : "projects");
  const dialog = useRef<HTMLDialogElement>(null);
  const [ready, setReady] = useState(!projectsConfigured);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("account") === "signin") dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let live = true;
    const auth = projectAuth();
    if (!auth) return;
    const unsubscribe = onAuthStateChanged(auth, current => {
      setUser(current);
      setCloud([]);
      setReady(true);
      if (current) void listCloudProjects().then(items => {
        if (live && auth.currentUser?.uid === current.uid) setCloud(items);
      }, () => {
        if (live && auth.currentUser?.uid === current.uid) setStatus("Could not load account projects.");
      });
    });
    return () => { live = false; unsubscribe(); };
  }, []);

  async function perform(action: () => void | Promise<void>) {
    setBusy(true); setStatus("");
    try { await action(); } catch (error) {
      setStatus(error instanceof Error ? error.message : "The project action failed.");
    } finally { setBusy(false); }
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void perform(async () => {
      const auth = projectAuth();
      if (!auth) throw new Error("Firebase Authentication is not configured.");
      const method = signup ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
      try {
        await method(auth, String(fields.get("email")), String(fields.get("password")));
      } catch {
        throw new Error(signup ? "Could not create account. Check the email and use a password of at least six characters."
          : "Could not sign in. Check your credentials and try again.");
      }
    });
  }

  function show(section: "projects" | "account") {
    setTab(section);
    setStatus("");
    dialog.current?.showModal();
  }

  return <div className="header-actions">
    <button type="button" onClick={() => show("projects")}>Projects</button>
    <button type="button" className="account-action" onClick={() => show("account")}>{user ? "Account" : "Sign in"}</button>
    <dialog ref={dialog} className="project-dialog" aria-labelledby="project-dialog-title">
      <header className="dialog-heading"><h2 id="project-dialog-title">{tab === "projects" ? "Projects" : user ? "Your account" : "Sign in to Neutron"}</h2>
        <button type="button" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button>
      </header>
      {tab === "projects" ? <>
      <p className="dialog-note">{user ? "Save your design and conversation history to your account." : "Save your design and conversation history in this browser."}</p>
    <div className="project-controls">
      <label>Project name <input value={title} placeholder="Checkout Under Pressure" maxLength={80} onChange={event => rename(event.target.value)} /></label>
      <button disabled={busy} onClick={newProject}>New project</button>
      <button disabled={busy || !ready} onClick={() => void perform(async () => {
        const project = snapshot();
        if (user) {
          await saveCloudProject(project);
          setCloud(await listCloudProjects());
        } else {
          saveLocalProject(project);
          setLocal(listLocalProjects());
        }
        setStatus(user ? "Saved to your account." : "Saved on this browser.");
      })}>Save project</button>
      <button disabled={busy} onClick={() => void perform(() => {
        const project = snapshot();
        const url = URL.createObjectURL(new Blob([writeProject(project)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `neutron-${project.id}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Project exported.");
      })}>Export project</button>
      <label>Import project <input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        void perform(async () => {
          if (file.size > projectSizeLimit) throw new Error("Project exceeds the 300 KB limit.");
          open({ ...readProject(await file.text()), id: crypto.randomUUID() });
          setStatus("Imported into the studio. Save to keep a copy.");
        });
      }} /></label>
    </div>
    {[{ label: "On this browser", items: local }, { label: "In your account", items: cloud }].map(group =>
      group.items.length > 0 && <div key={group.label}>
        <h3>{group.label}</h3>
        <ul>{group.items.map(project => <li key={project.id}>
          <button disabled={busy} onClick={() => { open(project); dialog.current?.close(); }}>{project.title}</button>
        </li>)}</ul>
      </div>)}
    </> : <>
    <p className="dialog-note">An account lets you reopen saved designs and conversations across browsers. You can also continue as a guest.</p>
    {user ? <div className="project-controls"><span>{user.email}</span>
      <button disabled={busy} onClick={() => void perform(async () => {
        const auth = projectAuth();
        if (auth) await signOut(auth);
      })}>Sign out</button>
    </div> : projectsConfigured && <form className="account-form" onSubmit={authenticate} key={String(signup)}>
      <label>Email <input name="email" type="email" autoComplete="email" required /></label>
      <label>Password <input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} required minLength={signup ? 6 : undefined} /></label>
      <button disabled={busy || !ready} className="primary-action" type="submit">{signup ? "Create account" : "Sign in"}</button>
      <button disabled={busy} type="button" onClick={() => setSignup(!signup)}>{signup ? "Use existing account" : "Sign up"}</button>
    </form>}
    {!projectsConfigured && <p>Account sync is unavailable on this deployment. You can still save locally or export a project.</p>}
    </>}
    {status && <p className="project-status" role="status">{status}</p>}
    </dialog>
  </div>;
}
