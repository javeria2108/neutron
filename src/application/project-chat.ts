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
  const history = project.history.map((entry, index) => ({ ...entry, ref: `Chat ${index + 1}`, index }));
  const earlier = history.slice(0, -8).filter(item => relevance(item.text) > 0)
    .sort((a, b) => relevance(b.text) - relevance(a.text) || b.index - a.index).slice(0, 4);
  const conversation = [...earlier, ...history.slice(-8)].sort((a, b) => a.index - b.index)
    .map(item => ({ ref: item.ref, role: item.role, text: item.text.slice(0, 700) }));
  const approvedChanges = (project.changes ?? []).slice(-16)
    .map(change => ({ ...change, ref: `Change ${change.number}`, text: change.text.slice(0, 650) }));
  const active = project.views[project.activeView];
  const views = project.views.map(({ name, draft }, index) => {
    const indexes = new Map(draft.nodes.map((node, position) => [node.id, position]));
    return {
      ref: `Design ${index + 1}`, name, active: index === project.activeView,
      components: draft.nodes.map(node => [node.name, node.kind]),
      connections: draft.edges.map(edge => [indexes.get(edge.source), indexes.get(edge.target)]),
    };
  });
  const omit = (value: object, fields: string[]) =>
    Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key)));
  const details = {
    components: active.draft.nodes.map(node => omit(node, ["id", "name", "kind"])),
    connections: active.draft.edges.map(edge => omit(edge, ["id", "source", "target"])),
    workload: { ...active.draft.workload, rootId: active.draft.nodes.findIndex(node => node.id === active.draft.workload.rootId) },
    faults: active.draft.faults.slice(0, 12).map(fault => ({
      ...fault, targetId: active.draft.nodes.findIndex(node => node.id === fault.targetId),
    })),
  };
  return { title: project.title, assumptions: project.assumptions, activeView: active.name, runMatchesDraft,
    views, activeSettings: details, approvedChanges, conversation };
}

export type ProjectChatContext = ReturnType<typeof buildProjectChatContext>;

export function isArchitectureOverviewQuestion(question: string) {
  return /\b(explain|describe|summari[sz]e|overview|walk (?:me|us) through|how does)\b/i.test(question) &&
    /\b(architecture|design|topology|system|workflow|graph)\b/i.test(question) &&
    !/\b(compare|difference|changed?|earlier|previous|before|after|recommend|improve|failed|failure|outage|debug)\b/i.test(question);
}

export function explainProjectDesign(project: Project, question: string) {
  const text = question.toLowerCase();
  const named = project.views.map((view, index) => ({ view, index }))
    .filter(({ view }) => view.name !== "Overview" && text.includes(view.name.toLowerCase()))
    .sort((a, b) => b.view.name.length - a.view.name.length)[0];
  const index = named?.index ?? (/\boverview\b/i.test(question) ? 0 : project.activeView);
  const { name, draft } = project.views[index];
  const detailed = /\b(detail\w*|settings|configuration)\b/i.test(question);
  const nodes = new Map(draft.nodes.map(node => [node.id, node]));
  const root = nodes.get(draft.workload.rootId);
  const citation = [{ ref: `Design ${index + 1}`, text: name }];
  const claims = [{
    text: `${project.title} · ${name} has ${draft.nodes.length} components and ${draft.edges.length} connections.` +
      (root ? ` Incoming requests start at ${root.name}.` : ""),
    context: citation, metrics: [], events: [],
  }];
  for (const node of [root, ...draft.nodes.filter(item => item.id !== root?.id)]) {
    if (!node) continue;
    const description = componentCatalog.find(item => item.kind === node.kind)?.description;
    const links = draft.edges.filter(edge => edge.source === node.id);
    const outgoing = links.map(edge => nodes.get(edge.target)?.name ?? edge.target);
    const settings = detailed ? ` Local processing: ${node.processingLatencyMs} ms; concurrent slots: ${node.maxConcurrent}.` : "";
    claims.push({
      text: `${node.name} (${node.kind}). ${description ?? ""}` +
        (outgoing.length ? ` Connected to ${outgoing.join(", ")}.` : "") +
        settings +
        (node.id !== root?.id && !draft.edges.some(edge => edge.target === node.id) ? " No incoming connection in this view." : ""),
      context: citation, metrics: [], events: [],
    });
  }
  if (project.assumptions) claims.push({ text: `Design assumptions: ${project.assumptions}`, context: citation, metrics: [], events: [] });
  const otherViews = project.views.filter((_, position) => position !== index);
  if (otherViews.length) claims.push({ text: `Available views: ${otherViews.map(view => view.name).join(", ")}.`,
    context: project.views.flatMap((view, position) => position === index ? [] : [{ ref: `Design ${position + 1}`, text: view.name }]),
    metrics: [], events: [] });
  return claims;
}
