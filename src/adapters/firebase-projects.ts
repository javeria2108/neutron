import { getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { collection, doc, getDocs, getFirestore, orderBy, query, setDoc } from "firebase/firestore";
import { readProject, writeProject, type Project } from "@/application/projects";

const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};
export const projectsConfigured = Boolean(config.apiKey && config.projectId && config.appId);

export function projectAuth() {
  if (!projectsConfigured) return null;
  const name = "neutron-projects";
  return getAuth(getApps().find(app => app.name === name) ?? initializeApp(config, name));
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
