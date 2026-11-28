import { readProject, writeProject, type Project } from "@/application/projects";

const prefix = "neutron:project:";

export function listLocalProjects() {
  const projects: Project[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const value = localStorage.getItem(key);
      if (value) projects.push(readProject(value));
    } catch {
      // Unreadable entries stay on disk and are excluded from the library.
    }
  }
  return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveLocalProject(project: Project) {
  localStorage.setItem(prefix + project.id, writeProject(project));
}
