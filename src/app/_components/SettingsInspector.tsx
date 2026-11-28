import type { FormEvent } from "react";
import { z } from "zod";
import { defaultCdnHitRate, defaultReplicationLagMs, defaultShardKeyCount, objectStorageDefaults, type Scenario, type ServiceKind } from "@/domain/model/scenario";
import { serviceSettings, edgeSettings, breakerSettings, updateService, updateDependency } from "@/application/scenario-edits";
import InfrastructureSymbol from "./infrastructure-symbol";
import { serviceClass } from "./service-node";

interface Props {
  scenario: Scenario;
  selected: string;
  message: string;
  report: (message: string) => void;
  onApply: (draft: Scenario) => void;
  onRename: (id: string, name: string, kind: ServiceKind) => void;
  onRemove: () => void;
}

function field(label: string, name: string, value: number, step = "1") {
  return (
    <label>
      {label}
      <input
        required
        type="number"
        name={name}
        defaultValue={value}
        step={step}
      />
    </label>
  );
}

export function SettingsInspector({ scenario, selected, message, report, onApply, onRename, onRemove }: Props) {
  const service = scenario.nodes.find((node) => node.id === selected);
  const edge = scenario.edges.find((item) => item.id === selected);
  const routing = service?.kind === "Load Balancer" || service?.kind === "Regional Router" || service?.kind === "Replica Pool" || service?.kind === "Sharded Store";
  const routes = routing ? scenario.edges.filter(item => item.source === selected) : [];

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (service) {
        const settings = serviceSettings.parse(values);
        onApply(updateService(scenario, { ...service, ...settings }));
        onRename(service.id, settings.name, service.kind);
      } else if (edge) {
        const settings = edgeSettings.parse(values);
        const circuitBreaker = values.breaker
          ? breakerSettings.parse(values)
          : undefined;
        onApply(updateDependency(scenario, { ...edge, ...settings, circuitBreaker }));
      }
      report("Settings saved.");
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      report(
        error.issues
          .map((issue) => issue.path.join(".") + " - " + issue.message)
          .join(". "),
      );
    }
  }

  return (
    <aside>
      <div className="inspector-label">Inspector</div>
      {service && (
        <span className={"inspector-symbol " + serviceClass(service.kind)}>
          <InfrastructureSymbol kind={service.kind} />
        </span>
      )}
      <h2>{service?.name ?? "Dependency"}</h2>
      <form key={JSON.stringify(service ?? edge)} onSubmit={save}>
        {service && (
          <>
            <p>{service.kind}</p>
            {routing && <>
              <p>{service.kind === "Regional Router" ? "Failover in connection order"
                : service.kind === "Replica Pool" ? "Least-loaded online Service instance"
                : service.kind === "Sharded Store" ? "Seeded key routing to Database partitions" : "Round-robin routing"}</p>
              {routes.length ? <ol aria-label="Routing targets">{routes.map(route =>
                <li key={route.id}>{scenario.nodes.find(node => node.id === route.target)?.name ?? route.target}</li>
              )}</ol> : <p>Connect at least one routing target.</p>}
            </>}
            <label>
              Name
              <input
                required
                name="name"
                defaultValue={service.name}
                maxLength={80}
              />
            </label>
            {field(
              "Processing latency (ms)",
              "processingLatencyMs",
              service.processingLatencyMs,
            )}
            {field(
              "Concurrent requests",
              "maxConcurrent",
              service.maxConcurrent,
            )}
            {field(
              service.kind === "Event Stream" ? "Retained record capacity" : "Queue capacity",
              "queueCapacity",
              service.queueCapacity,
            )}
            {field(
              "Failure probability (0 to 1)",
              "baseFailureRate",
              service.baseFailureRate,
              "any",
            )}
            {service.kind === "Cache" && field("Cache hit probability (0 to 1)", "cacheHitRate", service.cacheHitRate ?? 0, "any")}
            {service.kind === "CDN" && <>
              <p>Connect one origin. Edge hits skip the origin connection.</p>
              {field("CDN hit probability (0 to 1)", "cacheHitRate", service.cacheHitRate ?? defaultCdnHitRate, "any")}
            </>}
            {service.kind === "Sharded Store" && field("Simulated distinct keys", "shardKeyCount", service.shardKeyCount ?? defaultShardKeyCount)}
            {service.kind === "Rate Limiter" && <>
              {field("Requests per window", "rateLimit", service.rateLimit ?? scheduledDefaults.rateLimit)}
              {field("Window (ms)", "rateWindowMs", service.rateWindowMs ?? scheduledDefaults.rateWindowMs)}
            </>}
            {service.kind === "Scheduler" && field("Trigger interval (ms)", "scheduleIntervalMs", service.scheduleIntervalMs ?? scheduledDefaults.scheduleIntervalMs)}
            {service.kind === "Parallel Fan-out" && <p>Connect at least two branch targets and an optional Join directly to this node.</p>}
            {service.kind === "Sharded Store" && field("Simulated distinct keys", "shardKeyCount", service.shardKeyCount ?? defaultShardKeyCount)}
            {service.kind === "Parallel Fan-out" && <p>Connect at least two branch targets and an optional Join directly to this node.</p>}
            {service.kind === "Join" && field("Required branch successes (0 for all)", "joinRequiredSuccesses", service.joinRequiredSuccesses ?? 0)}
            {service.kind === "Read Replica" && <>
              <p>Connect to one primary Database. Replica reads are served locally.</p>
              {field("Replication lag (ms)", "replicationLagMs", service.replicationLagMs ?? defaultReplicationLagMs)}
            </>}
            {service.kind === "Object Storage" && <>
              <label>Storage operation <select name="storageOperation" defaultValue={service.storageOperation ?? objectStorageDefaults.storageOperation}>
                <option value="read">Read</option>
                <option value="write">Write</option>
              </select></label>
              {field("Object size (KiB)", "objectSizeKiB", service.objectSizeKiB ?? objectStorageDefaults.objectSizeKiB)}
              {field("Read throughput (KiB/s)", "readKiBPerSecond", service.readKiBPerSecond ?? objectStorageDefaults.readKiBPerSecond)}
              {field("Write throughput (KiB/s)", "writeKiBPerSecond", service.writeKiBPerSecond ?? objectStorageDefaults.writeKiBPerSecond)}
            </>}
          </>
        )}
        {edge && (
          <>
            <p>
              {scenario.nodes.find((n) => n.id === edge.source)?.name} to{" "}
              {scenario.nodes.find((n) => n.id === edge.target)?.name}
            </p>
            {field("Timeout (ms)", "timeoutMs", edge.timeoutMs)}
            {field("Maximum retries", "maxRetries", edge.maxRetries)}
            {field(
              "Retry backoff (ms)",
              "retryBackoffMs",
              edge.retryBackoffMs,
            )}
            <label>
              <input
                type="checkbox"
                name="breaker"
                defaultChecked={!!edge.circuitBreaker}
              />{" "}
              Enable circuit breaker
            </label>
            {field(
              "Failure threshold",
              "failureThreshold",
              edge.circuitBreaker?.failureThreshold ?? 3,
            )}
            {field(
              "Rolling window (ms)",
              "windowMs",
              edge.circuitBreaker?.windowMs ?? 5000,
            )}
            {field(
              "Open duration (ms)",
              "openDurationMs",
              edge.circuitBreaker?.openDurationMs ?? 2000,
            )}
            {field(
              "Half-open probes",
              "halfOpenMaxProbes",
              edge.circuitBreaker?.halfOpenMaxProbes ?? 1,
            )}
          </>
        )}
        <button className="save">Save settings</button>
      </form>
      {selected !== scenario.workload.rootId && (
        <button onClick={onRemove}>Remove selection</button>
      )}
      <p role="status">{message}</p>
    </aside>
  );
}
