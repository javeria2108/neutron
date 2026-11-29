import { z } from "zod";
import type { RunSeries } from "./compare-scenario";
import type { RunResult } from "../domain/simulation/run-simulation";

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

async function evidenceFor(label: string, run: RunResult) {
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
  const events = [...new Set(byKind.values())].sort((a, b) => a.id - b.id).map(event => ({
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
}).refine(claim => claim.metricKeys.length + claim.eventIds.length > 0);

export function readRunExplanation(value: unknown, evidence: RunEvidence) {
  const { claims } = z.strictObject({ claims: z.array(claimSchema).min(1).max(6) }).parse(value);
  const metrics = new Map(evidence.flatMap(run => run.metrics).map(metric => [metric.ref, metric]));
  const events = new Map(evidence.flatMap(run => run.events).map(event => [event.ref, event]));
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
  }));
}
