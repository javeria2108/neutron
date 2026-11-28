import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService } from '../model/scenario'
import { runSimulation } from './run-simulation'

test('a fixed-window limiter rejects excess calls without reaching the backend', () => {
  const checkout = checkoutScenario()
  const draft = {
    ...checkout, workload: { ...checkout.workload, durationMs: 400 },
    nodes: [checkout.nodes[0], { ...newService('limit', 'Limiter', 'Rate Limiter'), rateLimit: 1, rateWindowMs: 200 },
      newService('api', 'API', 'Service')],
    edges: [newDependency('gateway', 'limit'), newDependency('limit', 'api')],
  }
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 2, rejected: 2, rateLimited: 2 })
  expect(run.trace.filter(event => event.kind === 'attempt' && event.nodeId === 'api').map(event => event.requestId))
    .toEqual([1, 3])
  expect(runSimulation(draft)).toEqual(run)
})

test('a dead-letter queue retains exhausted jobs and reports overflow', () => {
  const checkout = checkoutScenario()
  const draft = {
    ...checkout, workload: { ...checkout.workload, durationMs: 200 },
    nodes: [
      checkout.nodes[0], newService('queue', 'Queue', 'Message Queue'),
      { ...newService('worker', 'Worker', 'Worker'), baseFailureRate: 1 },
      { ...newService('dlq', 'Dead letters', 'Dead Letter Queue'), queueCapacity: 1 },
    ],
    edges: [newDependency('gateway', 'queue'), { ...newDependency('queue', 'worker'), maxRetries: 1 }, newDependency('queue', 'dlq')],
  }
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ success: 2, jobsFailed: 2, retries: 2, deadLettersRetained: 1, deadLettersDropped: 1 })
  expect(run.trace.some(event => event.kind === 'attempt' && event.nodeId === 'dlq')).toBe(false)
})

test('scheduled work runs without traffic and reports a failed target during outage', () => {
  const checkout = checkoutScenario()
  const draft = {
    ...checkout, workload: { ...checkout.workload, durationMs: 300, arrivalRatePerSecond: 0 },
    nodes: [checkout.nodes[0], { ...newService('timer', 'Timer', 'Scheduler'), scheduleIntervalMs: 100 },
      newService('api', 'API', 'Service')],
    edges: [newDependency('gateway', 'timer'), newDependency('timer', 'api')],
    faults: [{ kind: 'outage' as const, targetId: 'api', startMs: 100, endMs: 200 }],
  }
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ attempted: 0, scheduledCompleted: 2, scheduledFailed: 1 })
  expect(run.trace.filter(event => event.kind === 'schedule-trigger').map(event => event.timeMs)).toEqual([0, 100, 200])
  expect(runSimulation(draft)).toEqual(run)
  const withTraffic = runSimulation({ ...draft, workload: { ...draft.workload, arrivalRatePerSecond: 10 } })
  expect(withTraffic.metrics).toMatchObject({ success: 3, scheduledCompleted: 2, scheduledFailed: 1 })
})
