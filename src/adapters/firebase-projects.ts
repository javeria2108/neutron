import { getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { collection, doc, getDocs, getFirestore, orderBy, query, setDoc } from "firebase/firestore";
import { readProject, writeProject, type Project } from "@/application/projects";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
    (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ? `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebaseapp.com` : undefined),
};
export const projectsConfigured = Boolean(config.apiKey && config.projectId && config.appId);

export function projectAuth() {
  if (!projectsConfigured) return null;
  const name = "neutron-projects";
  return getAuth(getApps().find(app => app.name === name) ?? initializeApp(config, name));
}

export function accountErrorMessage(error: unknown, signup: boolean) {
  const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
  switch (code) {
    case "auth/configuration-not-found":
      return "Firebase Authentication is not set up for this project. Open Authentication in the Firebase console, click Get started, and enable Email/Password.";
    case "auth/operation-not-allowed":
      return "Email/password authentication is disabled in Firebase. Enable Email/Password under Authentication → Sign-in method.";
    case "auth/admin-restricted-operation":
      return "This Firebase project restricts account creation to administrators.";
    case "auth/account-exists-with-different-credential":
      return "This email already uses another sign-in method. Sign in with that method.";
    case "auth/popup-blocked":
      return "Your browser blocked the Google sign-in window. Allow pop-ups for Neutron and retry.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Google sign-in was cancelled. You can try again.";
    case "auth/email-already-in-use":
      return "An account already uses this email. Choose Sign in.";
    case "auth/weak-password":
    case "auth/password-does-not-meet-requirements":
      return "The password does not meet this Firebase project's password policy.";
    case "auth/invalid-email":
      return "Firebase rejected the email address. Check its format.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "The email or password was not accepted.";
    case "auth/too-many-requests":
      return "Firebase temporarily blocked attempts. Wait and try again.";
    case "auth/network-request-failed":
      return "Could not reach Firebase Authentication. Check your connection and try again.";
    case "auth/app-not-authorized":
    case "auth/invalid-api-key":
    case "auth/unauthorized-domain":
      return "Firebase rejected this app's configuration. Check the web API key and authorized domain.";
    default:
      return `${signup ? "Could not create account." : "Could not sign in."}` +
        (typeof code === "string" && /^auth\/[a-z0-9-]+$/.test(code) ? ` (${code})` : "");
  }
}

export async function listCloudProjects() {
  const auth = projectAuth();
  if (!auth?.currentUser) return [];
  const projects = collection(getFirestore(auth.app), "users", auth.currentUser.uid, "projects");
  const result = await getDocs(query(projects, orderBy("updatedAt", "desc")));
  return result.docs.flatMap(item => {
    try {
      const value = readProject(item.data().payload);
      return value.id === item.id ? [value] : [];
    } catch {
      return [];
    }
  });
}

export async function saveCloudProject(project: Project) {
  const auth = projectAuth();
  if (!auth?.currentUser) throw new Error("Sign in to save to your account.");
  const ref = doc(getFirestore(auth.app), "users", auth.currentUser.uid, "projects", project.id);
  await setDoc(ref, { updatedAt: project.updatedAt, payload: writeProject(project) });
}
