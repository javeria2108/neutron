import { z } from "zod";
import { serviceKinds, type Scenario } from "../domain/model/scenario";
import { validateTopology } from "../domain/simulation/validate-run";

export const projectSizeLimit = 300_000;
const id = z.string().min(1).max(200);
const scalar = z.number().finite();
const scenarioSchema = z.object({
  schemaVersion: z.literal(1),
  nodes: z.array(z.object({
    id, name: z.string().min(1).max(80), kind: z.enum(serviceKinds),
    processingLatencyMs: scalar, maxConcurrent: scalar, queueCapacity: scalar, baseFailureRate: scalar,
    cacheHitRate: scalar.optional(), joinRequiredSuccesses: scalar.optional(),
    storageOperation: z.enum(["read", "write"]).optional(), objectSizeKiB: scalar.optional(),
    readKiBPerSecond: scalar.optional(), writeKiBPerSecond: scalar.optional(),
    replicationLagMs: scalar.optional(), shardKeyCount: scalar.optional(),
    rateLimit: scalar.optional(), rateWindowMs: scalar.optional(), scheduleIntervalMs: scalar.optional(),
  })).min(1).max(20),
  edges: z.array(z.object({
    id, source: id, target: id, timeoutMs: scalar, maxRetries: scalar, retryBackoffMs: scalar,
    circuitBreaker: z.object({
      failureThreshold: scalar, windowMs: scalar, openDurationMs: scalar, halfOpenMaxProbes: scalar,
    }).optional(),
  })).max(160),
  workload: z.object({ rootId: id, durationMs: scalar, arrivalRatePerSecond: scalar, seed: scalar }),
  faults: z.array(z.object({ kind: z.literal("outage"), targetId: id, startMs: scalar, endMs: scalar })).max(160),
}).transform((scenario: Scenario) => {
  validateTopology(scenario, true);
  return scenario;
});
const view = z.object({
  name: z.string().min(1).max(80),
  draft: scenarioSchema,
  original: scenarioSchema.optional(),
  positions: z.record(id, z.object({ x: scalar, y: scalar })).optional(),
});
const project = z.strictObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  title: z.string().trim().min(1).max(80),
  assumptions: z.string().max(800),
  activeView: z.number().int().min(0).max(8),
  views: z.array(view).min(1).max(9),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().min(1).max(2000) })).max(60),
  changes: z.array(z.object({
    number: z.number().int().positive(),
    view: z.string().min(1).max(80),
    text: z.string().min(1).max(1000),
  })).max(30).refine(items => items.every((item, index) => index === 0 || item.number > items[index - 1].number),
    "Change numbers must be in increasing order.").optional(),
  updatedAt: z.iso.datetime(),
}).refine(item => item.activeView < item.views.length, "The active view is missing.");

export type Project = z.infer<typeof project>;
export type ConversationEntry = Project["history"][number];
export type ProjectChange = NonNullable<Project["changes"]>[number];

export function readProject(text: string): Project {
  if (new TextEncoder().encode(text).length > projectSizeLimit) throw new Error("Project exceeds the 300 KB limit.");
  try {
    return project.parse(JSON.parse(text));
  } catch (error) {
    if (error instanceof z.ZodError) throw new Error(`Invalid project. ${error.issues[0].message}`);
    if (error instanceof SyntaxError) throw new Error("The file is not valid JSON.");
    throw error;
  }
}

export function writeProject(project: Project) {
  const text = JSON.stringify(project);
  readProject(text);
  return text;
}
