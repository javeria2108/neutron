import { expect, test } from "vitest";
import { checkoutScenario } from "../domain/model/checkout";
import { newDependency, newService } from "../domain/model/scenario";
import { compareOutage } from "./compare-scenario";
import { previewOutage } from "./outage-experiment";
import { buildRunEvidence, summarizeComparison } from "./run-evidence";

test("grounds a worker-outage explanation in sampled events and measured metrics", async () => {
  const checkout = checkoutScenario();
  const scenario = {
    ...checkout,
    nodes: [checkout.nodes[0], newService("jobs", "Uploads", "Message Queue"), newService("thumb", "Thumbnail worker", "Worker")],
    edges: [newDependency("gateway", "jobs"), newDependency("jobs", "thumb")],
    workload: { ...checkout.workload, durationMs: 200 },
  };
  const experiment = previewOutage(scenario, "Take the thumbnail worker down for 180 ms").experiment;
  const { series } = compareOutage(experiment, {});
  const evidence = await buildRunEvidence(series);
  expect(await buildRunEvidence(series)).toEqual(evidence);
  expect(evidence[0].scenarioHash).not.toBe(evidence[1].scenarioHash);
  const finished = evidence[1].events.find(event => event.kind === "job-finished")!;
  expect(evidence[1].metrics.filter(metric =>
    ["Faulted:success", "Faulted:jobsCompleted", "Faulted:peakBacklog"].includes(metric.ref)
  ).map(metric => metric.value)).toEqual([2, 2, 2]);
  expect(finished).toMatchObject({ kind: "job-finished", outcome: "success", nodeId: "jobs" });
  expect(finished.timeMs).toBeGreaterThan(180);
  const repaired = previewOutage(experiment.faulted, "Repair thumbnail worker").experiment;
  expect(summarizeComparison(compareOutage(repaired, series).series)).toEqual([
    expect.stringContaining("Baseline finished 2 of 2 requests successfully (100.0%)"),
    expect.stringContaining("2 peak pending deliveries"),
    expect.stringContaining("Repaired finished 2 of 2 requests successfully (100.0%)"),
  ]);

});
