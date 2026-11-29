import { useState } from 'react'
import type { RunResult } from '@/domain/simulation/run-simulation'

export default function RunSummary({ run, label, requestId, chooseRequest, inspectProblem }: {
  run: RunResult; label: string; requestId: number; chooseRequest: (id: number) => void; inspectProblem?: () => void;
}) {
  const [page, setPage] = useState(0)
  const { metrics, scenario } = run
  const labels = new Map(scenario.nodes.map(node => [node.id, node.name]))
  const events = run.trace.filter(event => event.requestId === requestId)
  const unsuccessful = metrics.failed + metrics.timeout + metrics.rejected
  return <div id="baseline-results" className="run-summary" aria-label={label + ' run results'}>
    <h2>{label} results</h2>
    <p className="run-meta">Engine {run.engineVersion} · seed {scenario.workload.seed} · {scenario.workload.arrivalRatePerSecond} req/s
      {' '}for {scenario.workload.durationMs / 1000} s · {scenario.faults.length ? 'scheduled faults' : 'no scheduled faults'}</p>
    <dl className="result-cards">{[
      ['Success rate', metrics.attempted ? `${(100 * metrics.success / metrics.attempted).toFixed(1)}%` : '—', `${metrics.success} of ${metrics.attempted} requests`],
      ['Successful p95', metrics.p95Ms === null ? '—' : `${metrics.p95Ms} ms`, '95th percentile latency'],
      ['Failed requests', metrics.failed + metrics.timeout + metrics.rejected, 'Failures, timeouts, and rejections'],
      ['Retry attempts', metrics.retries, 'Across all dependencies'],
    ].map(([label, value, note]) => <div key={label}><dt>{label}</dt><dd>{value}</dd><dd className="result-card-note">{note}</dd></div>)}</dl>
    {unsuccessful > 0 && <div className="result-followup">
      <div><strong>{unsuccessful === metrics.attempted ? "No requests succeeded" : "Some requests did not complete successfully"}</strong>
        <p>{[
          metrics.failed > 0 ? `${metrics.failed} failed` : "",
          metrics.timeout > 0 ? `${metrics.timeout} timed out` : "",
          metrics.rejected > 0 ? `${metrics.rejected} were rejected` : "",
        ].filter(Boolean).join(" · ")}</p></div>
      {inspectProblem && <button type="button" onClick={inspectProblem}>Replay first unsuccessful request</button>}
    </div>}
    {run.faultTimeline.length > 0 && <details className="result-detail"><summary>Outage timeline</summary>
      <ol aria-label="Outage timeline">{run.faultTimeline.map((event, index) =>
        <li key={index}>{event.timeMs} ms · {labels.get(event.targetId)} outage {event.kind === 'outage-start' ? 'started' : 'ended'}</li>)}</ol></details>}
    <details className="result-detail" open><summary>Run metrics</summary>
    <dl className="result-metrics">{Object.entries({
      Failed: metrics.failed,
      'Timed out': metrics.timeout, Rejected: metrics.rejected, Retries: metrics.retries,
      ...(metrics.jobsCompleted || metrics.jobsFailed ? { 'Jobs completed': metrics.jobsCompleted, 'Jobs failed': metrics.jobsFailed, 'Peak pending deliveries': metrics.peakBacklog } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Cache') ? { 'Cache hits': metrics.cacheHits, 'Cache misses': metrics.cacheMisses } : {}),
      ...(scenario.nodes.some(node => node.kind === 'CDN') ? { 'CDN hits': metrics.cdnHits, 'CDN misses': metrics.cdnMisses } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Rate Limiter') ? { 'Rate-limited calls': metrics.rateLimited } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Dead Letter Queue') ? { 'Dead letters retained': metrics.deadLettersRetained, 'Dead letters dropped': metrics.deadLettersDropped } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Scheduler') ? { 'Scheduled calls completed': metrics.scheduledCompleted, 'Scheduled calls failed': metrics.scheduledFailed } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Regional Router') ? { 'Route failovers': metrics.routeFailovers } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Event Stream') ? { 'Peak stream consumer lag': metrics.peakStreamLag } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Object Storage') ? { 'Object reads': metrics.objectReads, 'Object writes': metrics.objectWrites } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Read Replica') ? { 'Primary writes': metrics.primaryWrites, 'Replica reads': metrics.replicaReads, 'Stale replica reads': metrics.staleReplicaReads } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Replica Pool') ? { 'Pool unavailable': metrics.poolUnavailable, 'Pool saturated': metrics.poolSaturated } : {}),
      ...(scenario.nodes.some(node => node.kind === 'Sharded Store') ? { 'Shard requests': metrics.shardRequests, 'Shard failures': metrics.shardFailures } : {}),
      'Queue drops': metrics.queueDrops,
      'Successful p50': metrics.p50Ms === null ? '—' : `${metrics.p50Ms} ms`,
      'Successful p99': metrics.p99Ms === null ? '—' : `${metrics.p99Ms} ms`,
    }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
    {metrics.scheduledCompleted + metrics.scheduledFailed > 0 && <details><summary>Scheduled work trace</summary>
      <ol>{run.trace.filter(event => event.kind === 'schedule-finished').slice(0, 30).map(event =>
        <li key={event.id}>{event.timeMs} ms · {labels.get(event.nodeId)} · {event.outcome}</li>)}</ol>
    </details>}
    {metrics.attempted > 0 && <details className="result-detail"><summary>Request trace</summary>
      <label>Request number <input type="number" min={1} max={metrics.attempted} value={requestId}
        onChange={event => {
          chooseRequest(Math.max(1, Math.min(metrics.attempted, Math.trunc(Number(event.target.value)) || 1)))
          setPage(0)
        }} /></label>
      <div className="trace-scroll"><table><thead><tr><th>Time</th><th>Event</th><th>Component</th><th>Attempt</th><th>Outcome</th></tr></thead>
        <tbody>{events.slice(page * 100, (page + 1) * 100).map(event => <tr key={event.id}><td>{event.timeMs} ms</td><td>{event.kind}</td>
          <td>{labels.get(event.nodeId)}{event.routeTargetId && ` → ${labels.get(event.routeTargetId)}`}
            {event.streamConsumerId && ` → ${labels.get(event.streamConsumerId)}`}
            {event.replicaVersion !== undefined && ` · replica v${event.replicaVersion} / primary v${event.primaryVersion}`}
            {event.shardKey !== undefined && ` · key ${event.shardKey}`}
            {event.streamOffset !== undefined && ` · offset ${event.streamOffset}`}</td><td>{event.attemptId}</td><td>{event.outcome ?? '—'}</td></tr>)}</tbody>
      </table></div>
      {events.length > 100 && <nav aria-label="Trace pages">
        <button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span> Page {page + 1} of {Math.ceil(events.length / 100)} </span>
        <button disabled={(page + 1) * 100 >= events.length} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}</details>}
  </div>
}
