import { expect, test } from '@playwright/test'

import { stubCloud } from './stub-cloud'

test('approval retains the overview and every named workflow', async ({ page }) => {
  const feed = { source: 'gateway', target: 'feed' }
  const origin = { source: 'feed', target: 'database' }
  const upload = { source: 'gateway', target: 'upload' }
  const graph = {
    title: 'Media platform',
    assumptions: 'Each upload creates one thumbnail job.',
    nodes: [
      { id: 'gateway', name: 'API gateway', kind: 'Gateway' },
      { id: 'feed', name: 'Feed cache', kind: 'Cache' },
      { id: 'database', name: 'Feed database', kind: 'Database' },
      { id: 'upload', name: 'Upload service', kind: 'Service' },
    ],
    edges: [feed, origin, upload],
    workflows: [
      { name: 'Open feed', edges: [feed, origin] },
      { name: 'Upload media', edges: [upload] },
    ],
  }
  await stubCloud(page, () => graph)

  await page.goto('/studio')
  await page.getByRole('textbox', { name: 'Architecture prompt' }).fill('Design a media platform')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  const views = page.getByRole('combobox', { name: 'Canvas view' })
  await views.selectOption({ label: 'Upload media' })
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  const canvas = page.getByRole('region', { name: 'Architecture editor' })
  const node = (id: string) => canvas.locator(`.react-flow__node[data-id="${id}"]`)

  await expect(views).toHaveValue('1')
  await expect(node('upload')).toBeVisible()
  await expect(node('feed')).toHaveCount(0)
  await views.selectOption({ label: 'Overview' })
  await expect(node('upload')).toBeVisible()
  await expect(node('feed')).toBeVisible()
  await views.selectOption({ label: 'Open feed' })
  await expect(node('feed')).toBeVisible()
  await expect(node('upload')).toHaveCount(0)
  await node('feed').click()
  await page.getByLabel('Cache hit probability (0 to 1)').fill('1')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  const summary = page.locator('#baseline-results')
  await expect(summary.getByText('Cache hits', { exact: true }).locator('..')).toContainText('600')
  await expect(summary.getByText('Cache misses', { exact: true }).locator('..')).toContainText('0')
  await page.getByText('Architecture assumptions', { exact: true }).click()
  await expect(canvas.getByText(graph.assumptions, { exact: true })).toBeVisible()
  await views.selectOption({ label: 'Upload media' })
  await expect(node('upload')).toBeVisible()
  await expect(page.getByRole('heading', { name: graph.title })).toBeVisible()
})

test('a generated regional router shows fallback order and records failovers', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Regional service', assumptions: 'West is primary.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'router', name: 'Regional routing', kind: 'Regional Router' },
      { id: 'west', name: 'West', kind: 'Service' },
      { id: 'east', name: 'East', kind: 'Service' },
    ],
    edges: [
      { source: 'gateway', target: 'router' },
      { source: 'router', target: 'west' },
      { source: 'router', target: 'east' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design a regional service')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await page.locator('.react-flow__node[data-id="router"]').click()
  await expect(page.getByRole('list', { name: 'Routing targets' }).getByRole('listitem'))
    .toHaveText(['West', 'East'])
  await prompt.fill('Take West down for 10 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  const comparison = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Faulted', exact: true }) })
  await expect(comparison.getByRole('row', { name: /Route failovers/ }).getByRole('cell').nth(1)).toHaveText('100')
  await expect(comparison.getByRole('row', { name: /Success rate/ }).getByRole('cell').nth(1)).toHaveText('100%')
})

test('a generated Join uses the quorum set in the inspector', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Parallel services', assumptions: 'Both branches are required by default.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'fan', name: 'Parallel lookup', kind: 'Parallel Fan-out' },
      { id: 'first', name: 'First branch', kind: 'Service' },
      { id: 'second', name: 'Second branch', kind: 'Service' },
      { id: 'join', name: 'Gather results', kind: 'Join' },
    ],
    edges: [
      { source: 'gateway', target: 'fan' },
      { source: 'fan', target: 'first' },
      { source: 'fan', target: 'second' },
      { source: 'fan', target: 'join' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design two parallel branches and a join')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await prompt.fill('Take Second branch down for 10 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  const success = page.getByRole('row', { name: /Success rate/ }).getByRole('cell').nth(1)
  await expect(success).toHaveText('83.33%')

  await page.locator('.react-flow__node[data-id="join"]').click()
  await page.getByLabel('Required branch successes (0 for all)').fill('1')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await expect(success).toHaveText('100%')
  await page.getByText('Request trace', { exact: true }).click()
  await expect(page.locator('#baseline-results').getByRole('cell', { name: 'fan-out-complete', exact: true })).toBeVisible()
})

test('a generated stream exposes consumer lag and offsets during a worker outage', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Upload stream', assumptions: 'One partition tracks two consumers.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'stream', name: 'Upload events', kind: 'Event Stream' },
      { id: 'indexer', name: 'Indexer', kind: 'Worker' },
      { id: 'audit', name: 'Audit', kind: 'Worker' },
    ],
    edges: [
      { source: 'gateway', target: 'stream' },
      { source: 'stream', target: 'indexer' },
      { source: 'stream', target: 'audit' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design an upload stream with two consumers')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await prompt.fill('Take Indexer down for 1 second')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  await expect(page.getByRole('row', { name: /Peak stream consumer lag/ }).getByRole('cell').nth(1)).toHaveText('10')
  const trace = page.locator('#baseline-results')
  await trace.getByText('Request trace', { exact: true }).click()
  await expect(trace.getByRole('cell', { name: 'Upload events → Audit · offset 0' })).toBeVisible()
  await expect(trace.getByRole('cell', { name: 'Upload events → Indexer · offset 0' })).toBeVisible()
})

test('a storage operation can be configured and compared under outage', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Uploads', assumptions: 'One object per request.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'storage', name: 'Uploads', kind: 'Object Storage', storageOperation: 'write' },
    ],
    edges: [{ source: 'gateway', target: 'storage' }],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design object uploads')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await page.locator('.react-flow__node[data-id="storage"]').click()
  await expect(page.getByLabel('Storage operation')).toHaveValue('write')
  await page.getByLabel('Object size (KiB)').fill('128')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await prompt.fill('Take Uploads down for 10 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  const writes = page.getByRole('row', { name: /Object writes/ }).getByRole('cell')
  await expect(writes.nth(0)).toHaveText('600')
  await expect(writes.nth(1)).toHaveText('500')
})

test('a Read Replica exposes stale reads and availability during a replica outage', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Replicated database', assumptions: 'The primary writes before the replica reads.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'primary', name: 'Primary', kind: 'Database' },
      { id: 'replica', name: 'Replica', kind: 'Read Replica' },
    ],
    edges: [
      { source: 'gateway', target: 'primary' },
      { source: 'gateway', target: 'replica' },
      { source: 'replica', target: 'primary' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design a writable primary and a read replica')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await page.locator('.react-flow__node[data-id="replica"]').click()
  await expect(page.getByLabel('Replication lag (ms)')).toHaveValue('100')
  await prompt.fill('Take Replica down for 10 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  const writes = page.getByRole('row', { name: 'Primary writes' }).getByRole('cell')
  const stale = page.getByRole('row', { name: 'Stale replica reads' }).getByRole('cell')
  await expect(writes.nth(1)).toHaveText('600')
  await expect(stale.nth(0)).toHaveText('600')
  await expect(stale.nth(1)).toHaveText('500')
})

test('a replica pool shifts traffic and reports when all instances are offline', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Replicated service', assumptions: 'Two independently available instances.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'pool', name: 'API pool', kind: 'Replica Pool' },
      { id: 'alpha', name: 'Alpha', kind: 'Service' },
      { id: 'beta', name: 'Beta', kind: 'Service' },
    ],
    edges: [
      { source: 'gateway', target: 'pool' },
      { source: 'pool', target: 'alpha' },
      { source: 'pool', target: 'beta' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design a replica pool')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await page.locator('.react-flow__node[data-id="pool"]').click()
  await expect(page.getByText('Least-loaded online Service instance')).toBeVisible()
  for (const [name, unavailable] of [['Alpha', '0'], ['Beta', '100']]) {
    await prompt.fill(`Take ${name} down for 10 seconds`)
    await page.getByRole('button', { name: 'Preview experiment' }).click()
    await page.getByRole('button', { name: 'Run experiment' }).click()
    await expect(page.getByRole('row', { name: 'Pool unavailable' }).getByRole('cell').nth(1)).toHaveText(unavailable)
  }
})

test('a Sharded Store isolates failures to the offline partition', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Sharded database', assumptions: 'Each key belongs to one partition.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'store', name: 'Store', kind: 'Sharded Store' },
      { id: 'a', name: 'Partition A', kind: 'Database' },
      { id: 'b', name: 'Partition B', kind: 'Database' },
    ],
    edges: [
      { source: 'gateway', target: 'store' },
      { source: 'store', target: 'a' },
      { source: 'store', target: 'b' },
    ],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design a sharded database')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  await page.locator('.react-flow__node[data-id="store"]').click()
  await page.getByLabel('Simulated distinct keys').fill('16')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await prompt.fill('Take Partition A down for 60 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  const failures = page.getByRole('row', { name: 'Shard failures' }).getByRole('cell')
  await expect(failures.nth(0)).toHaveText('0')
  const failed = Number(await failures.nth(1).innerText())
  expect(failed).toBeGreaterThan(0)
  expect(failed).toBeLessThan(600)
  await page.getByText('Request trace', { exact: true }).click()
  await expect(page.locator('#baseline-results').getByRole('cell', { name: 'shard-routed' })).toBeVisible()
})

test('CDN edge hits serve requests during an origin outage', async ({ page }) => {
  await stubCloud(page, () => ({
    title: 'Edge delivery', assumptions: 'The CDN has one origin.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'cdn', name: 'Edge', kind: 'CDN' },
      { id: 'origin', name: 'Origin', kind: 'Service' },
    ],
    edges: [{ source: 'gateway', target: 'cdn' }, { source: 'cdn', target: 'origin' }],
  }))
  await page.goto('/studio')
  const prompt = page.getByLabel('Architecture prompt')
  await prompt.fill('Design a CDN with one origin')
  await page.getByRole('button', { name: 'Generate ↗' }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  const edge = page.locator('.react-flow__node[data-id="cdn"]')
  const probability = page.getByLabel('CDN hit probability (0 to 1)')
  const success = page.getByRole('row', { name: 'Success rate' }).getByRole('cell').nth(1)
  await edge.click()
  await probability.fill('1')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await prompt.fill('Take Origin down for 10 seconds')
  await page.getByRole('button', { name: 'Preview experiment' }).click()
  await page.getByRole('button', { name: 'Run experiment' }).click()
  await expect(success).toHaveText('100%')
  await expect(page.getByRole('row', { name: 'CDN hits' }).getByRole('cell').nth(1)).toHaveText('600')
  await edge.click()
  await probability.fill('0')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await expect(success).toHaveText('83.33%')
  await expect(page.getByRole('row', { name: 'CDN misses' }).getByRole('cell').nth(1)).toHaveText('600')
})

test('project chat includes earlier conversation, applied edits, and matching historical runs', async ({ page }) => {
  let calls = 0
  await stubCloud(page, prompt => {
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
    calls++
    expect(context.project.activeView).toBe('Overview')
    expect(context.project.views[0].components).toContainEqual(expect.objectContaining({ name: 'Orders', kind: 'Service' }))
    if (calls === 1) return 'Orders is in the checkout design.'
    expect(context.project.conversation).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'Orders is in the checkout design.' }),
    ]))
    expect(context.project.approvedChanges[0].text).toContain('processingLatencyMs: 10 → 100')
    expect(context.runHistory).toEqual([
      { label: 'Run 1', view: 'Overview', afterChange: 0 },
      { label: 'Run 2', view: 'Overview', afterChange: 1 },
    ])
    expect(context.evidence.map((run: { metrics: unknown[] }) => run.metrics)).toEqual(expect.arrayContaining([
      expect.arrayContaining([expect.objectContaining({ ref: 'Run 1:p95Ms', value: 50 })]),
      expect.arrayContaining([expect.objectContaining({ ref: 'Run 2:p95Ms', value: 140 })]),
    ]))
    return 'The Orders latency change increased p95.'
  })
  await page.goto('/studio')
  const question = page.getByLabel('Question about these runs')
  const ask = page.getByRole('button', { name: 'Ask Run Chat' })
  await question.fill('Where is Orders in this design?')
  await ask.click()
  const chat = page.getByRole('log', { name: 'Run conversation' })
  await expect(chat.getByText('Orders is in the checkout design.')).toBeVisible()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await page.locator('.react-flow__node').filter({ hasText: /^Orders$/ }).click()
  await page.getByLabel('Processing latency (ms)').fill('100')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await question.fill('What did we change, and did it help?')
  await ask.click()
  await expect(chat.getByText('The Orders latency change increased p95.')).toBeVisible()
  await expect(chat.getByText(/^Evidence/)).toHaveCount(0)
})

test('Run Chat answers the cache-removal question before any runs', async ({ page }) => {
  const graph = {
    title: 'Media platform', assumptions: 'Feed reads go through the cache.',
    nodes: [
      { id: 'gateway', name: 'Gateway', kind: 'Gateway' },
      { id: 'feed', name: 'Feed Service', kind: 'Service' },
      { id: 'cache', name: 'Feed Cache', kind: 'Cache' },
      { id: 'replica', name: 'Media Read Replica', kind: 'Read Replica' },
      { id: 'primary', name: 'Media Primary Database', kind: 'Database' },
    ],
    edges: [
      { source: 'gateway', target: 'feed' }, { source: 'feed', target: 'cache' },
      { source: 'cache', target: 'replica' }, { source: 'replica', target: 'primary' },
    ],
    workflows: [],
  }
  let offline = false
  await stubCloud(page, prompt => {
    if (!prompt.startsWith("You are Neutron")) return graph
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
    expect(context.evidence).toEqual([])
    expect(context.project.views[0].connections).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceName: 'Feed Service', targetName: 'Feed Cache' }),
      expect.objectContaining({ sourceName: 'Feed Cache', targetName: 'Media Read Replica' }),
    ]))
    expect(context.project.views[0].components).toContainEqual(expect.objectContaining({ name: 'Feed Cache', cacheHitRate: 0.8 }))
    expect(prompt).toContain('reason from the actual components and connections even when no simulation exists')
    return 'If you reconnect Feed Service directly to Media Read Replica, reads that used to hit Feed Cache will reach the replica. Expect more replica traffic.'
  }, url => offline || url.includes('gemini-3.8-flash'))
  await page.goto('/studio')
  await page.getByLabel('Architecture prompt').fill('Design a media platform')
  await page.getByRole('button', { name: /^Generate/ }).click()
  await page.getByRole('button', { name: 'Replace canvas' }).click()
  const ask = async () => {
    await page.getByLabel('Question about these runs').fill('What will happen if I remove the cache between Feed Service and Media Read Replica?')
    await page.getByRole('button', { name: 'Ask Run Chat' }).click()
  }
  const chat = page.getByRole('log', { name: 'Run conversation' })
  await ask()
  await expect(chat.getByText(/gemini-3.5-flash-lite/)).toBeVisible()
  await expect(chat.getByText(/Expect more replica traffic/)).toBeVisible()
  offline = true
  await ask()
  await expect(chat.getByText(/Deleting the cache without reconnecting its neighbors breaks that path/)).toBeVisible()
  await expect(chat.getByText(/^Evidence/)).toHaveCount(0)
})
