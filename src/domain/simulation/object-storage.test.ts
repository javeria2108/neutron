import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(operation: 'read' | 'write'): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    workload: { ...checkout.workload, durationMs: 200 },
    nodes: [
      checkout.nodes[0],
      { ...newService('storage', 'Uploads', 'Object Storage'), storageOperation: operation,
        objectSizeKiB: 100, readKiBPerSecond: 10000, writeKiBPerSecond: 2000 },
    ],
    edges: [newDependency('gateway', 'storage')],
  }
}

test('read and write throughput produce distinct transfer times', () => {
  expect(runSimulation(topology('read')).metrics).toMatchObject({ p95Ms: 30, objectReads: 2, objectWrites: 0 })
  expect(runSimulation(topology('write')).metrics).toMatchObject({ p95Ms: 70, objectReads: 0, objectWrites: 2 })
})

test('an outage fails a write attempt and the retry transfers after recovery', () => {
  const draft = topology('write')
  draft.faults = [{ kind: 'outage', targetId: 'storage', startMs: 0, endMs: 60 }]
  draft.edges[0].maxRetries = 1
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 2, retries: 1, objectWrites: 2 })
  expect(run.trace.filter(event => event.kind === 'object-write' && event.requestId === 1)
    .map(event => [event.timeMs, event.outcome])).toEqual([[20, 'failed'], [130, 'success']])
  expect(runSimulation(draft)).toEqual(run)
})

test('a caller timeout can precede a completed object transfer', () => {
  const draft = topology('write')
  draft.edges[0].timeoutMs = 30
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 0, timeout: 2, objectWrites: 2 })
  expect(run.trace.some(event => event.kind === 'late-response' && event.outcome === 'success')).toBe(true)
  draft.nodes[1].writeKiBPerSecond = 0
  expect(() => runSimulation(draft)).toThrow('write throughput')
})
