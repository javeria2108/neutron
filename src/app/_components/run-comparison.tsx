import type { RunSeries } from '@/application/compare-scenario'
import type { RunResult } from '@/domain/simulation/run-simulation'

const rows: { label: string; value: (r: RunResult) => number | null; unit: string }[] = [
  { label: 'Success rate', value: r => r.metrics.attempted ? 100 * r.metrics.success / r.metrics.attempted : null, unit: '%' },
  { label: 'Successful p95', value: r => r.metrics.p95Ms, unit: ' ms' },
  { label: 'Root timeouts', value: r => r.metrics.timeout, unit: '' },
  { label: 'Root timeout rate', value: r => r.metrics.attempted ? 100 * r.metrics.timeout / r.metrics.attempted : null, unit: '%' },
  { label: 'Retry attempts', value: r => r.metrics.retries, unit: '' },
  { label: 'Breaker fast failures', value: r => r.metrics.fastFailures, unit: '' },
  { label: 'Circuit opens', value: r => r.metrics.circuitOpens, unit: '' },
  { label: 'Jobs completed', value: r => r.metrics.jobsCompleted, unit: '' },
  { label: 'Jobs failed', value: r => r.metrics.jobsFailed, unit: '' },
  { label: 'Peak pending deliveries', value: r => r.metrics.peakBacklog, unit: '' },
  { label: 'Queue drops', value: r => r.metrics.queueDrops, unit: '' },
]

const cacheRows: typeof rows = [
  { label: 'Cache hits', value: r => r.metrics.cacheHits, unit: '' },
  { label: 'Cache misses', value: r => r.metrics.cacheMisses, unit: '' },
]

export default function RunComparison({ series }: { series: RunSeries }) {
  const outageTarget = series.outageTargetId
  const thirdLabel = outageTarget ? 'Repaired' : 'Mitigated'
  const runs = [series.Baseline, series.Faulted, series[thirdLabel]]
  const displayedRows = [...rows]
  const hasKind = (kind: RunResult['scenario']['nodes'][number]['kind']) =>
    runs.some(run => run?.scenario.nodes.some(node => node.kind === kind))
  if (hasKind('Rate Limiter')) displayedRows.push({ label: 'Rate-limited calls', value: r => r.metrics.rateLimited, unit: '' })
  if (hasKind('Dead Letter Queue')) displayedRows.push(
    { label: 'Dead letters retained', value: r => r.metrics.deadLettersRetained, unit: '' },
    { label: 'Dead letters dropped', value: r => r.metrics.deadLettersDropped, unit: '' },
  )
  if (hasKind('Scheduler')) displayedRows.push(
    { label: 'Scheduled calls completed', value: r => r.metrics.scheduledCompleted, unit: '' },
    { label: 'Scheduled calls failed', value: r => r.metrics.scheduledFailed, unit: '' },
  )
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Cache'))) displayedRows.push(...cacheRows)
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'CDN'))) {
    displayedRows.push(
      { label: 'CDN hits', value: r => r.metrics.cdnHits, unit: '' },
      { label: 'CDN misses', value: r => r.metrics.cdnMisses, unit: '' },
    )
  }
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Regional Router'))) {
    displayedRows.push({ label: 'Route failovers', value: r => r.metrics.routeFailovers, unit: '' })
  }
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Event Stream'))) {
    displayedRows.push({ label: 'Peak stream consumer lag', value: r => r.metrics.peakStreamLag, unit: '' })
  }
  const reference = series.Faulted?.scenario
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Object Storage'))) {
    displayedRows.push(
      { label: 'Object reads', value: r => r.metrics.objectReads, unit: '' },
      { label: 'Object writes', value: r => r.metrics.objectWrites, unit: '' },
    )
  }
  const repaired = series.Mitigated?.scenario
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Read Replica'))) {
    displayedRows.push(
      { label: 'Primary writes', value: r => r.metrics.primaryWrites, unit: '' },
      { label: 'Replica reads', value: r => r.metrics.replicaReads, unit: '' },
      { label: 'Stale replica reads', value: r => r.metrics.staleReplicaReads, unit: '' },
    )
  }
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Replica Pool'))) {
    displayedRows.push(
      { label: 'Pool unavailable', value: r => r.metrics.poolUnavailable, unit: '' },
      { label: 'Pool saturated', value: r => r.metrics.poolSaturated, unit: '' },
    )
  }
  if (runs.some(run => run?.scenario.nodes.some(node => node.kind === 'Sharded Store'))) {
    displayedRows.push(
      { label: 'Shard requests', value: r => r.metrics.shardRequests, unit: '' },
      { label: 'Shard failures', value: r => r.metrics.shardFailures, unit: '' },
    )
  }
  const name = (id: string) => reference?.nodes.find(node => node.id === id)?.name ?? id
  return <details className="comparison" open={!!reference}><summary>Run comparison</summary>
    {reference && <p>Matched workload: seed {reference.workload.seed}, {reference.workload.arrivalRatePerSecond} req/s
      for {reference.workload.durationMs / 1000} s.
      {outageTarget
        ? <> Baseline and repaired runs omit the {name(outageTarget)} outage. Other scheduled outages are shared.
          {reference.faults.filter(f => f.targetId === outageTarget).map((f, index) =>
            <span key={index}> Faulted schedule [{f.startMs}, {f.endMs}) ms.</span>)}</>
        : <> Baseline has no outage.
          {reference.faults.map((f, index) => <span key={index}> Faulted and mitigation scenarios use {name(f.targetId)} outage [{f.startMs}, {f.endMs}) ms.</span>)}</>}</p>}
    {repaired?.edges.filter(edge => edge.circuitBreaker).map(edge => {
      const policy = edge.circuitBreaker!
      return <p key={edge.id}>Change: breaker enabled on {name(edge.source)} → {name(edge.target)}.
        Threshold {policy.failureThreshold} in {policy.windowMs} ms, open {policy.openDurationMs} ms,
        up to {policy.halfOpenMaxProbes} recovery probes.</p>
    })}
    <div className="trace-scroll"><table><thead><tr><th>Metric</th><th>Baseline</th><th>Faulted</th><th>{thirdLabel}</th><th>{thirdLabel} − faulted</th></tr></thead>
      <tbody>{displayedRows.map(row => {
        const values = runs.map(run => run ? row.value(run) : null)
        const delta = values[1] !== null && values[2] !== null ? values[2] - values[1] : null
        return <tr key={row.label}><th>{row.label}</th>{values.map((value, index) =>
          <td key={index}>{value === null ? '—' : Number(value.toFixed(2)) + row.unit}</td>)}
          <td>{delta === null ? '—' : (delta > 0 ? '+' : '') + Number(delta.toFixed(2)) + (row.unit === '%' ? ' pp' : row.unit)}</td></tr>
      })}</tbody></table></div>
  </details>
}
