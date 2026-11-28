import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    nodes: [
      checkout.nodes[0], { ...newService('store', 'Partitioned store', 'Sharded Store'), shardKeyCount: 16 },
      newService('a', 'Partition A', 'Database'), newService('b', 'Partition B', 'Database'),
    ],
    edges: [
      newDependency('gateway', 'store'), { ...newDependency('store', 'a'), maxRetries: 1 }, newDependency('store', 'b'),
    ],
    workload: { ...checkout.workload, durationMs: 3200 },
  }
}

test('keys keep the same partition through an outage, and retries stay on that partition', () => {
  const draft = topology()
  const baseline = runSimulation(draft)
  const faultedDraft: Scenario = {
    ...draft, faults: [{ kind: 'outage', targetId: 'a', startMs: 0, endMs: 3200 }],
  }
  const faulted = runSimulation(faultedDraft)
  const assignments = (run: typeof faulted) => run.trace.filter(event => event.kind === 'shard-routed')
    .map(event => [event.shardKey, event.routeTargetId])
  const routes = assignments(faulted)
  expect(routes).toEqual(assignments(baseline))
  expect(routes.slice(16)).toEqual(routes.slice(0, 16))
  const failed = routes.filter(([, target]) => target === 'a').length
  expect(failed).toBeGreaterThan(0)
  expect(failed).toBeLessThan(32)
  expect(faulted.metrics).toMatchObject({
    success: 32 - failed, failed, retries: failed, shardRequests: 32, shardFailures: failed,
  })
  expect(faulted.trace.filter(event => event.kind === 'shard-finished' && event.outcome !== 'success')
    .every(event => event.routeTargetId === 'a')).toBe(true)
  expect(runSimulation(faultedDraft)).toEqual(faulted)
})

test('the store requires database partitions and a positive key count', () => {
  const draft = topology()
  draft.nodes[1].shardKeyCount = 0
  expect(() => runSimulation(draft)).toThrow('simulated key count')
  draft.nodes[1].shardKeyCount = 16
  draft.nodes[2].kind = 'Service'
  expect(() => runSimulation(draft)).toThrow('at least two Database partitions')
})
