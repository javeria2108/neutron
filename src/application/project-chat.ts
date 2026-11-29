import type { Project } from "./projects";
import type { Scenario } from "../domain/model/scenario";
import type { RunEvidence } from "./run-evidence";
import { componentCatalog } from "../domain/model/component-catalog";

export type ProjectRun = { label: string; view: string; afterChange: number; evidence: RunEvidence[number] };

export function summarizeDraftChange(before: Scenario, after: Scenario) {
  const changes: string[] = [];
  const name = (id: string) => after.nodes.find(node => node.id === id)?.name ?? before.nodes.find(node => node.id === id)?.name ?? id;
  const compare = <T extends { id: string }>(old: T[], next: T[], title: (item: T) => string) => {
    for (const item of next) {
      const previous = old.find(candidate => candidate.id === item.id);
      if (!previous) { changes.push(`Added ${title(item)}.`); continue; }
      const fields = new Set([...Object.keys(previous), ...Object.keys(item)] as (keyof T)[]);
      for (const field of fields) {
        if (JSON.stringify(previous[field]) === JSON.stringify(item[field])) continue;
        changes.push(`${title(item)} ${String(field)}: ${JSON.stringify(previous[field]) ?? "unset"} → ${JSON.stringify(item[field]) ?? "unset"}.`);
      }
    }
    for (const item of old) if (!next.some(candidate => candidate.id === item.id)) changes.push(`Removed ${title(item)}.`);
  };
  compare(before.nodes, after.nodes, node => node.name);
  compare(before.edges, after.edges, edge => `${name(edge.source)} → ${name(edge.target)}`);
  const faultKey = (fault: Scenario["faults"][number]) => JSON.stringify(fault);
  for (const [source, other, verb] of [[after.faults, before.faults, "Scheduled"], [before.faults, after.faults, "Removed"]] as const) {
    for (const fault of source) if (!other.some(item => faultKey(item) === faultKey(fault))) {
      changes.push(`${verb} ${name(fault.targetId)} outage [${fault.startMs}, ${fault.endMs}) ms.`);
    }
  }
  for (const key of ["arrivalRatePerSecond", "durationMs", "seed"] as const) {
    if (before.workload[key] !== after.workload[key]) changes.push(`Workload ${key}: ${before.workload[key]} → ${after.workload[key]}.`);
  }
  return changes.join(" ").slice(0, 1000);
}

export function buildProjectChatContext(project: Project, question: string, runMatchesDraft: boolean) {
  const terms = new Set(question.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(word => word.length >= 4) ?? []);
  const relevance = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .reduce((count, word) => count + Number(terms.has(word)), 0);
  const history = project.history.map((entry, index) => ({ ...entry, index }));
  const earlier = history.slice(0, -8).filter(item => relevance(item.text) > 0)
    .sort((a, b) => relevance(b.text) - relevance(a.text) || b.index - a.index).slice(0, 4);
  const conversation = [...earlier, ...history.slice(-8)].sort((a, b) => a.index - b.index)
    .map(item => ({ role: item.role, text: item.text.slice(0, 700) }));
  const approvedChanges = (project.changes ?? []).slice(-16)
    .map(change => ({ ...change, text: change.text.slice(0, 650) }));
  const active = project.views[project.activeView];
  const views = project.views.map(({ name, draft }, index) => {
    const names = new Map(draft.nodes.map(node => [node.id, node.name]));
    return {
      name, active: index === project.activeView,
      components: draft.nodes,
      connections: draft.edges.map(edge => ({
        ...edge, sourceName: names.get(edge.source), targetName: names.get(edge.target),
      })),
      workload: { ...draft.workload, entryPoint: names.get(draft.workload.rootId) },
      faults: draft.faults.map(fault => ({ ...fault, targetName: names.get(fault.targetId) })),
    };
  });
  return { title: project.title, assumptions: project.assumptions, activeView: active.name, runMatchesDraft,
    views, approvedChanges, conversation };
}

export type ProjectChatContext = ReturnType<typeof buildProjectChatContext>;

export function explainProjectDesign(project: Project, question: string) {
  const query = question.toLowerCase();
  const view = project.views.filter(view => view.name.toLowerCase() !== "overview" && query.includes(view.name.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length)[0] ??
    (query.includes("overview") ? project.views[0] : project.views[project.activeView]);
  const { draft } = view;
  const nodes = new Map(draft.nodes.map(node => [node.id, node]));
  const root = nodes.get(draft.workload.rootId);
  const neighbors = (id: string, direction: "source" | "target") =>
    draft.edges.filter(edge => edge[direction] === id)
      .flatMap(edge => nodes.get(direction === "source" ? edge.target : edge.source) ?? []);
  if (/\b(cache|caching)\b/i.test(question) && /\b(remove|bypass|skip|drop|disable|delete|without)\b/i.test(question)) {
    const caches = draft.nodes.filter(node => node.kind === "Cache");
    const matching = caches.filter(node => query.includes(node.name.toLowerCase()) ||
      (neighbors(node.id, "target").some(upstream => query.includes(upstream.name.toLowerCase())) &&
        neighbors(node.id, "source").some(downstream => query.includes(downstream.name.toLowerCase()))));
    const candidates = matching.length ? matching : caches;
    if (candidates.length === 1) {
      const [cache] = candidates;
      const upstream = neighbors(cache.id, "target");
      const downstream = neighbors(cache.id, "source");
      if (upstream.length && downstream.length) {
        return [
          `In ${view.name}, ${upstream.map(node => node.name).join(", ")} uses ${cache.name} to serve hits locally. Misses continue to ${downstream.map(node => node.name).join(", ")}.`,
          `If you delete ${cache.name} and reconnect those components directly, reads on that path will go downstream, including the reads the cache used to serve. Expect more downstream traffic and less cushioning during slowdowns.${downstream.some(node => node.kind === "Read Replica") ? " Reads can still be stale because the replica has its own replication lag." : ""}`,
          "Deleting the cache without reconnecting its neighbors breaks that path. A before-and-after simulation can show how the bypass affects latency and failures under the same workload.",
        ].join("\n\n");
      }
    }
  }
  if (!/\b(explain|describe|summari[sz]e|overview|walk (?:me|us) through|how does)\b/i.test(question) ||
      !/\b(architecture|design|topology|system|workflow|graph)\b/i.test(question)) return "";
  const paths = draft.edges.map(edge => `${nodes.get(edge.source)?.name ?? edge.source} → ${nodes.get(edge.target)?.name ?? edge.target}`);
  const roles = draft.nodes.map(node => {
    const description = componentCatalog.find(item => item.kind === node.kind)?.description;
    return description ? `${node.name}: ${description}` : node.name;
  });
  return [
    `In ${view.name}, ${root ? `requests start at ${root.name}. ` : ""}The design has ${draft.nodes.length} components.`,
    paths.join("\n"),
    roles.join("\n"),
  ].filter(Boolean).join("\n\n");
}
