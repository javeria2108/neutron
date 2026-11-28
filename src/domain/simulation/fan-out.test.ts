import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(quorum: number): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    workload: { ...checkout.workload, durationMs: 100 },
    nodes: [
      checkout.nodes[0], newService('fan', 'Fan', 'Parallel Fan-out'),
      newService('fast', 'Fast', 'Service'),
      { ...newService('slow', 'Slow', 'Service'), processingLatencyMs: 50 },
      { ...newService('join', 'Join', 'Join'), joinRequiredSuccesses: quorum },
      newService('next', 'Continuation', 'Service'),
    ],
    edges: [
      newDependency('gateway', 'fan'), newDependency('fan', 'fast'),
      newDependency('fan', 'slow'), newDependency('fan', 'join'), newDependency('join', 'next'),
    ],
  }
}

test('branches launch together and the default join waits for the slower branch', () => {
  const scenario = topology(0)
  const run = runSimulation(scenario)
  const attempts = run.trace.filter(event => event.kind === 'attempt' && event.callerId === 'fan')
  expect(attempts.map(event => [event.nodeId, event.timeMs])).toEqual([['fast', 20], ['slow', 20], ['join', 70]])
  expect(run.metrics).toMatchObject({ success: 1, p95Ms: 90 })
  expect(runSimulation(scenario)).toEqual(run)
})

test('a branch outage blocks an all-success join but a quorum continues once', () => {
  const faults = [{ kind: 'outage' as const, targetId: 'slow', startMs: 0, endMs: 100 }]
  const blocked = runSimulation({ ...topology(0), faults })
  expect(blocked.metrics.failed).toBe(1)
  expect(blocked.trace.some(event => event.nodeId === 'join')).toBe(false)
  const quorum = runSimulation({ ...topology(1), faults })
  expect(quorum.metrics).toMatchObject({ success: 1, p95Ms: 50 })
  expect(quorum.trace.filter(event => event.nodeId === 'join' && event.kind === 'attempt'))
    .toMatchObject([{ timeMs: 30 }])
  expect(quorum.trace.find(event => event.nodeId === 'slow' && event.kind === 'service-finished'))
    .toMatchObject({ timeMs: 70, outcome: 'failed' })
})

test('a quorum cannot exceed the branch count', () => {
  expect(() => runSimulation(topology(3))).toThrow('Join success quorum cannot exceed the number of branches')
})
