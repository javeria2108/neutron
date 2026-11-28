import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(lag: number): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    workload: { ...checkout.workload, durationMs: 300 },
    nodes: [
      checkout.nodes[0], newService('primary', 'Primary', 'Database'),
      { ...newService('replica', 'Replica', 'Read Replica'), replicationLagMs: lag },
    ],
    edges: [
      newDependency('gateway', 'primary'), newDependency('gateway', 'replica'),
      newDependency('replica', 'primary'),
    ],
  }
}

test('replica reads observe version lag without calling the primary', () => {
  const draft = topology(40)
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 3, primaryWrites: 3, replicaReads: 3, staleReplicaReads: 3 })
  expect(run.trace.find(event => event.kind === 'replica-stale-read'))
    .toMatchObject({ timeMs: 30, replicaVersion: 0, primaryVersion: 1 })
  expect(run.trace.find(event => event.kind === 'replica-applied')).toMatchObject({ timeMs: 60, replicaVersion: 1 })
  expect(run.trace.some(event => event.kind === 'attempt' && event.callerId === 'replica')).toBe(false)
  expect(runSimulation(topology(0)).metrics.staleReplicaReads).toBe(0)
  expect(runSimulation(draft)).toEqual(run)
})

test('replication waits through a replica outage and then applies versions in order', () => {
  const draft = topology(40)
  draft.faults = [{ kind: 'outage', targetId: 'replica', startMs: 0, endMs: 200 }]
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 1, failed: 2, primaryWrites: 3, replicaReads: 1, staleReplicaReads: 1 })
  expect(run.trace.filter(event => event.kind === 'replica-applied').map(event => [event.timeMs, event.replicaVersion]))
    .toEqual([[200, 1], [200, 2], [260, 3]])
  expect(run.trace.find(event => event.kind === 'replica-stale-read')).toMatchObject({ primaryVersion: 3, replicaVersion: 2 })
})

test('an offline primary does not interrupt replica-only reads', () => {
  const draft = topology(40)
  draft.edges = draft.edges.slice(1)
  draft.faults = [{ kind: 'outage', targetId: 'primary', startMs: 0, endMs: 300 }]
  expect(runSimulation(draft).metrics).toMatchObject({ success: 3, primaryWrites: 0, replicaReads: 3, staleReplicaReads: 0 })
  draft.edges.pop()
  expect(() => runSimulation({ ...draft, nodes: draft.nodes.filter(node => node.id !== 'primary'), faults: [] }))
    .toThrow('exactly one primary Database')
})
