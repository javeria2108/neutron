import { useState } from "react";
import { simulationLimits, type Scenario } from "@/domain/model/scenario";
import { validateTopology } from "@/domain/simulation/validate-run";

export default function WorkloadSettings({ scenario, update }: {
  scenario: Scenario; update: (scenario: Scenario) => void;
}) {
  const [status, setStatus] = useState("");
  return <details className="workload-settings">
    <summary>Workload settings</summary>
    <form key={JSON.stringify(scenario.workload)} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const draft = { ...scenario, workload: { ...scenario.workload,
        durationMs: Number(data.get("duration")) * 1000, arrivalRatePerSecond: Number(data.get("rate")),
      } };
      try {
        validateTopology(draft, true);
        update(draft);
        setStatus("Workload saved.");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Invalid workload.");
      }
    }}>
      <label>Simulation duration (seconds)<input name="duration" type="number" min=".001" step=".001"
        max={simulationLimits.virtualTimeMs / 1000} defaultValue={scenario.workload.durationMs / 1000} required /></label>
      <label>Requests per second<input name="rate" type="number" min="0" max="1000" step="any"
        defaultValue={scenario.workload.arrivalRatePerSecond} required /></label>
      <button type="submit">Save workload</button>
    </form>
    <p>Runs are bounded by request and trace limits. For a one-day workload, start with 86,400 seconds and 0.01 requests per second (864 requests).</p>
    {status && <p aria-live="polite">{status}</p>}
  </details>;
}
