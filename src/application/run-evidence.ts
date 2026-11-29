import { z } from "zod";
import type { RunSeries } from "./compare-scenario";
import type { RunResult } from "../domain/simulation/run-simulation";
import type { ProjectChatContext } from "./project-chat";

const labels = ["Baseline", "Faulted", "Mitigated", "Repaired"] as const;
const eventKinds = new Set([
  "arrival", "outage-hit", "timeout", "queue-drop", "retry", "fast-fail",
  "circuit-open", "circuit-half-open", "circuit-close", "root-finished",
  "job-accepted", "job-finished",
  "cache-hit", "cache-miss", "route-selected", "route-failover",
  "fan-out-start", "fan-out-complete",
  "stream-appended", "stream-offset-advanced",
  "object-read", "object-write",
  "primary-write", "replica-applied", "replica-fresh-read", "replica-stale-read",
  "pool-unavailable", "pool-saturated",
  "shard-routed", "shard-finished",
  "cdn-hit", "cdn-miss",
  "rate-limited", "dead-letter-retained", "dead-letter-dropped", "schedule-trigger", "schedule-finished",
]);

type TraceEvent = RunResult["trace"][number];
type Unsuccessful = "failed" | "timeout" | "rejected";
const failureKinds: Partial<Record<TraceEvent["kind"], Unsuccessful>> = {
  timeout: "timeout", "queue-drop": "rejected", "rate-limited": "rejected", "fast-fail": "rejected",
  "pool-unavailable": "rejected", "pool-saturated": "rejected", "outage-hit": "failed", "service-complete": "failed",
};

function requestProblems(run: RunResult) {
  const pending = new Map<number, Partial<Record<Unsuccessful, TraceEvent>>>();
  const groups = new Map<string, { count: number; example: TraceEvent }>();
  for (const event of run.trace) {
    if (event.kind === "root-finished") {
      const candidate = pending.get(event.requestId);
      pending.delete(event.requestId);
      if (!event.outcome || event.outcome === "success") continue;
      const example = candidate?.[event.outcome];
      if (!example) continue;
      const key = JSON.stringify([example.kind, example.nodeId, example.callerId]);
      const group = groups.get(key);
      if (group) group.count++;
      else groups.set(key, { count: 1, example });
      continue;
    }
    const category = failureKinds[event.kind];
    if (!category || (event.kind === "service-complete" && event.outcome !== "failed")) continue;
    const candidate = pending.get(event.requestId) ?? {};
    if (candidate[category]?.kind !== "outage-hit") candidate[category] = event;
    pending.set(event.requestId, candidate);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 3);
}

export async function evidenceFor(label: string, run: RunResult) {
  const { scenario, trace } = run;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(scenario)));
  const workers = new Set(scenario.nodes.filter(node => node.kind === "Worker").map(node => node.id));
  const lastOutageEnd = scenario.faults.reduce((latest, fault) => Math.max(latest, fault.endMs), 0);
  const byKind = new Map<string, (typeof trace)[number]>();
  let streamConsumersSampled = 0;
  for (const event of trace) {
    if (lastOutageEnd && event.timeMs >= lastOutageEnd && event.kind === "root-finished" &&
      event.outcome === "success" && !byKind.has("first-success-after-outages")) {
      byKind.set("first-success-after-outages", event);
    }
    const workerFinished = event.kind === "service-finished" && workers.has(event.nodeId);
    if (!workerFinished && !eventKinds.has(event.kind)) continue;
    const terminal = workerFinished || event.kind === "job-finished" || event.kind === "root-finished" ||
      event.kind === "fan-out-complete" || event.kind === "object-read" || event.kind === "object-write" || event.kind === "shard-finished";
    const kind = event.kind === "stream-offset-advanced"
      ? JSON.stringify([event.kind, event.nodeId, event.streamConsumerId])
      : terminal ? `${event.kind}:${event.outcome}` : event.kind;
    if (byKind.has(kind)) continue;
    if (event.kind === "stream-offset-advanced" && streamConsumersSampled++ >= 8) continue;
    byKind.set(kind, event);
  }
  const problems = requestProblems(run);
  const events = [...new Set([...byKind.values(), ...problems.map(group => group.example)])].sort((a, b) => a.id - b.id).map(event => ({
    ...event, ref: `${label}:${event.id}`,
  }));
  const relevantIds = new Set(events.flatMap(event => [event.nodeId, event.callerId, event.routeTargetId, event.streamConsumerId]));
  for (const fault of scenario.faults.slice(0, 8)) relevantIds.add(fault.targetId);
  return {
    label,
    engineVersion: run.engineVersion,
    scenarioHash: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join(""),
    workload: scenario.workload,
    faults: scenario.faults.slice(0, 8),
    components: scenario.nodes.filter(node => relevantIds.has(node.id)).map(node => ({
      ...node, name: node.name.slice(0, 80),
    })),
    dependencies: scenario.edges.filter(edge => relevantIds.has(edge.source) && relevantIds.has(edge.target)).slice(0, 8),
    metrics: Object.entries(run.metrics).map(([key, value]) => ({ ref: `${label}:${key}`, value })),
    requestProblems: problems.map(group => ({ count: group.count, eventRef: `${label}:${group.example.id}` })),
    events,
  };
}

export async function buildRunEvidence(series: RunSeries) {
  return Promise.all(labels.flatMap(label => {
    const run = series[label];
    return run ? [evidenceFor(label, run)] : [];
  }));
}

export type RunEvidence = Awaited<ReturnType<typeof buildRunEvidence>>;

export function summarizeComparison(series: RunSeries) {
  return labels.flatMap(label => {
    const metrics = series[label]?.metrics;
    if (!metrics) return [];
    const rate = metrics.attempted ? ` (${(100 * metrics.success / metrics.attempted).toFixed(1)}%)` : "";
    const hasJobs = labels.some(key => {
      const stats = series[key]?.metrics;
      return stats && (stats.jobsCompleted || stats.jobsFailed || stats.peakBacklog);
    });
    return [`${label} finished ${metrics.success} of ${metrics.attempted} requests successfully${rate}.` +
      (metrics.timeout || metrics.rejected || metrics.queueDrops
        ? ` ${metrics.timeout} timed out, ${metrics.rejected} were rejected, and ${metrics.queueDrops} queue drops were recorded.` : "") +
      (hasJobs ? ` Background jobs completed ${metrics.jobsCompleted}, failed ${metrics.jobsFailed}, with ${metrics.peakBacklog} peak pending deliveries.` : "")];
  });
}

const claimSchema = z.strictObject({
  text: z.string().trim().min(1).max(500),
  metricKeys: z.array(z.string()).max(8),
  eventIds: z.array(z.string()).max(8),
  contextRefs: z.array(z.string()).max(8).default([]),
}).refine(claim => claim.metricKeys.length + claim.eventIds.length + claim.contextRefs.length > 0);

export function readRunExplanation(value: unknown, evidence: RunEvidence, project?: ProjectChatContext) {
  const { claims } = z.strictObject({ claims: z.array(claimSchema).min(1).max(6) }).parse(value);
  const metrics = new Map(evidence.flatMap(run => run.metrics).map(metric => [metric.ref, metric]));
  const events = new Map(evidence.flatMap(run => run.events).map(event => [event.ref, event]));
  const context = new Map([
    ...(project?.views.map(view => [view.ref, view.name] as const) ?? []),
    ...(project?.approvedChanges.map(change => [change.ref, `${change.view} · ${change.text}`] as const) ?? []),
    ...(project?.conversation.map(entry => [entry.ref, entry.text] as const) ?? []),
  ]);
  return claims.map(claim => ({
    text: claim.text,
    metrics: [...new Set(claim.metricKeys)].map(ref => {
      const metric = metrics.get(ref);
      if (!metric) throw new Error("The explanation cited an unknown metric.");
      return metric;
    }),
    events: [...new Set(claim.eventIds)].map(ref => {
      const event = events.get(ref);
      if (!event) throw new Error("The explanation cited an event outside the evidence sample.");
      return event;
    }),
    context: [...new Set(claim.contextRefs)].map(ref => {
      const text = context.get(ref);
      if (!text) throw new Error("The explanation cited unknown project context.");
      return { ref, text };
    }),
  }));
}

export function isRoutineFailureQuestion(question: string) {
  return /\b(why|what|how)\b/i.test(question) &&
    /\b(fail\w*|reject\w*|time(?:d)?\s*out|timeouts?|queue drops?|went wrong|didn.t (?:work|succeed|go through)|no (?:requests )?succeed\w*)\b/i.test(question) &&
    !/\b(compare|versus|difference|after repair|before and after|fix|prevent|changed?|earlier|previous|first outage)\b/i.test(question);
}

export function explainMeasuredRun(question: string, series: RunSeries): ReturnType<typeof readRunExplanation> {
  const named = labels.find(label => series[label] && new RegExp(`\\b${label}\\b`, "i").test(question));
  const label = named ?? [...labels].reverse().find(item => series[item]);
  const run = label && series[label];
  if (!label || !run) return [];
  const { metrics, scenario } = run;
  const unsuccessful = metrics.attempted - metrics.success;
  const metricsFor = (...keys: (keyof typeof metrics)[]) => keys.map(key => ({ ref: `${label}:${key}`, value: metrics[key] }));
  const name = (id?: string) => scenario.nodes.find(node => node.id === id)?.name ?? id;
  const outcomes = [
    metrics.timeout ? `${metrics.timeout} timed out` : "",
    metrics.rejected ? `${metrics.rejected} were rejected` : "",
    metrics.failed ? `${metrics.failed} returned a failure` : "",
  ].filter(Boolean);
  const outcomeText = metrics.attempted === 0 ? `${label} ran with no incoming requests.`
    : unsuccessful === 0 ? `All ${metrics.attempted} requests succeeded in the ${label.toLowerCase()} run.`
    : `${unsuccessful} of ${metrics.attempted} requests did not succeed in the ${label.toLowerCase()} run. ${outcomes.join("; ")}.`;
  const performance = metrics.p95Ms !== null
    ? [{ text: `95% of successful requests finished in ${metrics.p95Ms} ms or less.`, metrics: metricsFor("p95Ms"), events: [] }] : [];
  const jobs = metrics.jobsCompleted || metrics.jobsFailed || metrics.peakBacklog
    ? [{ text: `Background delivery finished separately: ${metrics.jobsCompleted} completed, ${metrics.jobsFailed} failed, and the pending queue peaked at ${metrics.peakBacklog}.`,
        metrics: metricsFor("jobsCompleted", "jobsFailed", "peakBacklog"), events: [] }] : [];
  return [{ text: outcomeText, metrics: metricsFor("attempted", "success", "timeout", "rejected", "failed"), events: [], context: [] },
    ...requestProblems(run).map(({ count, example }) => {
      const service = name(example.nodeId);
      const edge = scenario.edges.find(item => item.source === example.callerId && item.target === example.nodeId);
      const latency = scenario.nodes.find(node => node.id === example.nodeId)?.processingLatencyMs;
      const cause = example.kind === "queue-drop" ? `a full queue at ${service}`
        : example.kind === "timeout" ? `a missed deadline on ${name(example.callerId)} → ${service}${edge ? ` (configured at ${edge.timeoutMs} ms)` : ""}`
        : example.kind === "outage-hit" ? `a scheduled outage at ${service}`
        : `${example.kind.replaceAll("-", " ")} at ${service}`;
      const timing = example.kind === "timeout" && edge && latency !== undefined && latency > edge.timeoutMs
        ? ` ${service}'s configured processing time alone is ${latency} ms.` : "";
      return { text: `The trace shows ${cause} in ${count} unsuccessful ${count === 1 ? "request" : "requests"}.${timing}`,
        metrics: [], events: [{ ...example, ref: `${label}:${example.id}` }], context: [] };
    }), ...[...performance, ...jobs].map(claim => ({ ...claim, context: [] }))];
}
