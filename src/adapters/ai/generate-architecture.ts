import { Schema } from 'firebase/ai'
import { componentCatalog, serviceKinds } from '@/domain/model/component-catalog'
import { generateStructured } from './firebase-feasibility'

const schema = Schema.object({ properties: {
  title: Schema.string(), assumptions: Schema.string(),
  nodes: Schema.array({ items: Schema.object({ properties: {
    id: Schema.string(), name: Schema.string(), kind: Schema.enumString({ enum: serviceKinds }),
    joinRequiredSuccesses: Schema.integer(),
    storageOperation: Schema.enumString({ enum: ['read', 'write'] }),
  }, optionalProperties: ['joinRequiredSuccesses', 'storageOperation'] }) }),
  workflows: Schema.array({ items: Schema.object({ properties: { name: Schema.string(), edges: Schema.array({ items: Schema.object({ properties: { source: Schema.string(), target: Schema.string() } }) }) } }) }),
  edges: Schema.array({ items: Schema.object({ properties: { source: Schema.string(), target: Schema.string() } }) }),
} })

export function generateArchitecture(description: string, correction?: string) {
  const prompt = [
    'Design a detailed proposed architecture. For a real product label it as a proposed design and explain the modeled workflow. Include meaningful subsystems for the requested use case. Support synchronous calls and background publishing. A Message Queue distributes accepted jobs across workers; a Pub/Sub Topic delivers to every connected worker. Brokers can also connect to one terminal Dead Letter Queue for exhausted deliveries.',
    'Return named user workflows such as Open feed or Upload media, each a connected subset of the overview edges starting at its Gateway. Include only calls used by that workflow, including its asynchronous deliveries.',
    'Connect Load Balancer and Regional Router nodes to at least one target. Order Regional Router edges primary first, followed by fallback targets. Include fallback routes in workflows that model regional failover.',
    'Connect Parallel Fan-out directly to at least two branch nodes and optionally one Join. Branch nodes must not connect to the Join. Connect the Join to any downstream continuation. Set joinRequiredSuccesses only on Join and only when a quorum is requested. Otherwise all branches must succeed. Include the branches and Join connections in workflows that use them.',
    'An Event Stream models one ordered partition. Connect it to one or more Worker nodes, each with its own offset. Include those workers in workflows that publish records.',
    'Set storageOperation only on Object Storage nodes. Use write for storing uploads and read for retrieving data.',
    'Connect Read Replica to exactly one primary Database using a replica-to-primary edge. This edge describes replication and does not forward reads. Connect the primary separately on a write path. Include the linking edge in workflows that contain the replica.',
    'Connect Replica Pool directly to one or more Service instances. The pool dispatches each call to one online instance with available capacity.',
    'Connect Sharded Store directly to at least two Database partitions. Preserve partition edge order and include every partition in any workflow containing the store.',
    'Connect each CDN directly to exactly one origin, and include that connection in any workflow containing the CDN.',
    'Connect a Scheduler to at least one target and link it from the gateway for the diagram. It triggers independently of gateway requests. A Rate Limiter applies a fixed-window budget before calling its dependencies.',
    'Use one root Gateway. Connect every node, avoid cycles, allow at most 20 nodes and 8 downstream calls per node.',
    'Use unique lowercase slug IDs starting with a letter. Edges reference those IDs.',
    'Limit title, node names and workflow names to 80 characters, IDs to 60, assumptions to 800 characters, and workflows to 8. Every workflow must have at least one edge. For upload/thumbnail processing, a runnable path is Gateway -> upload Service -> Message Queue -> Worker.',
    'State important modeling assumptions including any requested behavior that cannot run. Never claim unsupported behavior.',
    JSON.stringify(componentCatalog),
    JSON.stringify(description),
    ...(correction ? [JSON.stringify({ previousValidationError: correction }), "Return a complete corrected graph for the original request."] : []),
  ].join('\n')
  return generateStructured('cloud', prompt, schema, () => {}, 'gemini-4-hydrogen')
}
