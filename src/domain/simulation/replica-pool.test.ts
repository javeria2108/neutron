import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(): Scenario {
  const checkout = checkoutScenario()
  const instance = (id: string) => ({
    ...newService(id, id.toUpperCase(), 'Service'), processingLatencyMs: 150, maxConcurrent: 1, queueCapacity: 0,
  })
  return {
    ...checkout,
    workload: { ...checkout.workload, durationMs: 300 },
    nodes: [checkout.nodes[0], newService('pool', 'Pool', 'Replica Pool'), instance('a'), instance('b')],
    edges: [newDependency('gateway', 'pool'), newDependency('pool', 'a'), newDependency('pool', 'b')],
  }
}

test('a pool skips the offline instance, preserves the healthy instance limit, and routes to recovered capacity', () => {
  const baseline = topology()
  const draft = { ...baseline, faults: [{ kind: 'outage' as const, targetId: 'a', startMs: 0, endMs: 200 }] }
  expect(runSimulation(baseline).metrics).toMatchObject({ success: 3, poolUnavailable: 0, poolSaturated: 0 })
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 2, rejected: 1, queueDrops: 0, poolSaturated: 1, poolUnavailable: 0 })
  expect(run.trace.filter(event => event.kind === 'route-selected').map(event => [event.requestId, event.routeTargetId]))
    .toEqual([[1, 'b'], [3, 'a']])
  expect(run.trace.find(event => event.kind === 'pool-saturated')).toMatchObject({ requestId: 2, nodeId: 'pool' })
  expect(runSimulation(draft)).toEqual(run)
})

test('a pool reports unavailable separately when every instance is offline', () => {
  const draft = topology()
  draft.faults = ['a', 'b'].map(targetId => ({ kind: 'outage', targetId, startMs: 0, endMs: 300 }))
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 0, rejected: 3, poolUnavailable: 3, poolSaturated: 0 })
  expect(run.trace.some(event => event.kind === 'attempt' && event.callerId === 'pool')).toBe(false)
  draft.nodes[2].kind = 'Database'
  expect(() => runSimulation(draft)).toThrow('one or more Service instances')
})
