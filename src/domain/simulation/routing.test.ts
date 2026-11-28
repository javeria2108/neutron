import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(kind: 'Load Balancer' | 'Regional Router'): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    nodes: [
      checkout.nodes[0], newService('router', kind, kind),
      newService('west', 'West', 'Service'), newService('east', 'East', 'Service'),
    ],
    edges: [newDependency('gateway', 'router'), newDependency('router', 'west'), newDependency('router', 'east')],
    workload: { ...checkout.workload, durationMs: 400 },
    faults: [{ kind: 'outage', targetId: 'west', startMs: 0, endMs: 200 }],
  }
}

test('round-robin dispatches to one target and reports failures from that target', () => {
  const scenario = topology('Load Balancer')
  const run = runSimulation(scenario)
  expect(run.metrics).toMatchObject({ success: 3, failed: 1, routeFailovers: 0 })
  expect(run.trace.filter(event => event.kind === 'route-selected').map(event => event.routeTargetId))
    .toEqual(['west', 'east', 'west', 'east'])
  expect(run.trace.filter(event => event.kind === 'attempt' && event.callerId === 'router')).toHaveLength(4)
  expect(runSimulation(scenario)).toEqual(run)
})

test('regional failover honors retries, restores primary routing after recovery, and can exhaust all routes', () => {
  const scenario = topology('Regional Router')
  scenario.edges[1].maxRetries = 1
  const run = runSimulation(scenario)
  expect(run.metrics).toMatchObject({ success: 4, retries: 2, routeFailovers: 2 })
  const first = run.trace.filter(event => event.requestId === 1)
  expect(first.filter(event => event.kind === 'attempt' && event.callerId === 'router').map(event => event.nodeId))
    .toEqual(['west', 'west', 'east'])
  expect(first.find(event => event.kind === 'route-failover')).toMatchObject({
    nodeId: 'router', routeTargetId: 'east', outcome: 'failed',
  })
  expect(run.trace.filter(event => event.kind === 'route-failover').map(event => event.requestId)).toEqual([1, 2])
  const allDown = runSimulation({
    ...scenario, faults: [...scenario.faults, { kind: 'outage', targetId: 'east', startMs: 0, endMs: 200 }],
  })
  expect(allDown.metrics).toMatchObject({ success: 2, failed: 2, routeFailovers: 2 })
})

test('a router requires a downstream target', () => {
  const scenario = topology('Regional Router')
  expect(() => runSimulation({ ...scenario, nodes: scenario.nodes.slice(0, 2), edges: scenario.edges.slice(0, 1), faults: [] }))
    .toThrow('Connect Regional Router to at least one routing target')
})
