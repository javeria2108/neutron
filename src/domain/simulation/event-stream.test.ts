import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(capacity: number): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    workload: { ...checkout.workload, durationMs: 400 },
    nodes: [
      checkout.nodes[0],
      { ...newService('stream', 'Upload events', 'Event Stream'), queueCapacity: capacity },
      newService('index', 'Indexer', 'Worker'), newService('audit', 'Audit', 'Worker'),
    ],
    edges: [newDependency('gateway', 'stream'), newDependency('stream', 'index'), newDependency('stream', 'audit')],
    faults: [{ kind: 'outage', targetId: 'index', startMs: 0, endMs: 250 }],
  }
}

test('an offline consumer accumulates lag and catches up in order while another continues', () => {
  const scenario = topology(16)
  const run = runSimulation(scenario)
  const progress = (id: string) => run.trace.filter(event => event.kind === 'stream-offset-advanced' && event.streamConsumerId === id)
  expect(run.metrics).toMatchObject({ success: 4, jobsCompleted: 8, jobsFailed: 0, peakStreamLag: 3 })
  expect(progress('audit').map(event => event.streamOffset)).toEqual([0, 1, 2, 3])
  expect(progress('index').map(event => event.streamOffset)).toEqual([0, 1, 2, 3])
  expect(progress('audit')[0].timeMs).toBe(30)
  expect(progress('index')[0].timeMs).toBe(260)
  expect(runSimulation(scenario)).toEqual(run)
})

test('full retention rejects publication until the slow consumer advances', () => {
  const run = runSimulation(topology(2))
  expect(run.metrics).toMatchObject({ success: 3, rejected: 1, queueDrops: 1, jobsCompleted: 6, peakStreamLag: 2 })
  expect(run.trace.filter(event => event.kind === 'stream-appended').map(event => [event.requestId, event.streamOffset]))
    .toEqual([[1, 0], [2, 1], [4, 2]])
})
