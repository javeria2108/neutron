# Architecture decisions, assumptions, risks

## ADR-001: Pure TypeScript discrete-event engine
**Decision:** A deterministic event queue in a framework-independent domain module. **Reason:** reproducibility, testability, explainability, portability. **Tradeoff:** not a realistic network emulator.

## ADR-002: Engine 1.1 synchronous DAG semantics
**Decision:** MVP supports required sequential downstream calls in a DAG. **Reason:** unambiguous causal propagation in limited time. **Tradeoff:** no real-world concurrency/fanout/queues; clearly disclose.

## ADR-003: AI as validated adapter
**Decision:** AI proposes commands and explains evidence; cannot alter results or execute unapproved changes. **Reason:** deterministic correctness. **Tradeoff:** extra validation UX.

## ADR-004: Local-first persistence
**Decision:** Save locally, optional Firestore later. **Reason:** offline usability, privacy, scope control. **Tradeoff:** no cross-device sync in MVP.

## ADR-005: Initial feasibility adapter (historical)
**Decision:** Local model handles bounded structured edits; cloud handles evidence explanation. **Reason:** local model capability limits. **Tradeoff:** hybrid feature may be less impressive than full generation; make value observable.

## ADR-006: Original editor-first direction (superseded)
The first workbench verified deterministic comparisons and selected-target hybrid edits. ADR-013 supersedes the initial product sequence.

## ADR-007: Scheduler spike ordering
Events are dequeued by ascending virtual time, then ascending numeric priority. Equal time and priority use FIFO insertion order via a queue-assigned sequence number. Use a sorted array for the spike. Event-kind priority assignments remain an open decision for the simulation core. Keep the sorted array until profiling shows queue operations matter at target workloads. Then consider an array-backed binary min-heap with O(log n) enqueue and dequeue. Preserve the comparator, public API, and golden ordering test.

## ADR-008: Firebase feasibility route
Use reCAPTCHA Enterprise for cloud App Check to match the Firebase web app registration. Use separate local-only and cloud-only requests for the same sample command so cloud submission requires a deliberate click and timings are comparable. Display the response metadata as the observed source and validate the returned sample without applying edits. Live inference and offline behavior require manual verification with a configured Firebase project and supported desktop Chrome. The Firebase umbrella SDK currently installs a Firestore/gRPC dependency chain flagged by npm audit. The feasibility route imports only Firebase App, App Check, and AI Logic. Recheck the advisory after SDK updates.

## ADR-009: Hackathon test scope
Use integration coverage for the checkout demo and AI edit boundaries. Reserve isolated unit tests for crucial correctness rules. Prioritize delivering and verifying one working slice at a time.

## ADR-010: Deliver product features directly
Start the editor with the five-node checkout graph and the production scenario fields. Keep canvas coordinates in presentation state. Allow disconnected components while editing and require a reachable graph before running. Editor defaults are scenario inputs. The demo workload still needs calibration against engine output.

## ADR-011: Baseline engine semantics
The arrival window is half-open. Drain accepted work after the final arrival. At equal virtual times process local completions (including their synchronous responses), deadlines, retries, then arrivals. Within each class use queue sequence order. Services hold a concurrency slot while awaiting sequential dependencies. A timeout releases the caller from waiting, while the downstream work continues and a late reply is recorded. Each attempt has one accepted outcome. Key failure sampling by seed and request/attempt path. Root latency percentiles use successful requests only. Version 1.0-baseline handled healthy traffic. Version 1.1 adds the outage and breaker behavior below. Cap scheduled actions at 100,000 and trace records at 200,000 per run.

## ADR-012: Outage and breaker comparisons
Determine outage exposure at service start using the half-open interval [startMs, endMs). Keep the configured processing delay for an affected call. Record outage boundaries in the run timeline and exposure in the request trace. Each protected edge owns a fresh breaker per run. Count accepted attempt failures in (now - windowMs, now]. Once the open period expires, the next attempt admits a recovery probe and records the half-open transition. The first settled probe determines recovery or reopening. A generation number prevents older outstanding attempts from modifying the new state. A blocked attempt immediately rejects on that edge and skips its retries.

Compare matched snapshots by rerunning reference scenarios when the draft changes. Derive the healthy and unprotected outage runs from the same graph, seed and workload as the mitigated scenario. Only the breaker settings differ between the faulted and mitigated columns.

## Open decisions (resolve early)
- Exact Firebase AI Logic SDK version, supported local inference modes and device compatibility: verify from current official docs.
- Whether structured JSON output is natively enforced locally or needs prompt+parse+retry: test.
- Failure semantics for in-flight calls during outage: default start-time outcome; verify fixture.
- Circuit breaker threshold and half-open behavior: freeze before implementation.
- Hosting target and billing requirements: verify early.

## Risk register
| Risk | Impact | Mitigation |
|---|---|---|
| Gemini Nano unavailable on demo hardware | Critical | Day-1 spike; supported device; manual fallback; never fake |
| AI JSON malformed | High | Zod + semantic validation + preview + reject |
| Simulation grows complex/unreliable | Critical | Strict MVP semantics, invariants, golden tests |
| Mitigation does not improve success | Medium | Show honest tradeoffs; tune demo scenario without rigging metrics |
| Too much UI polish too early | High | Vertical slices; baseline demo first |
| Cloud quota/billing issue | Medium | Quotas, explicit limits, fallback, early deployment test |
| Misleading production claims | High | Clearly state modeled assumptions and limitations |
| Deadline slips | Critical | Track end-to-end acceptance and flag schedule risks as soon as they appear |

## ADR-013: Prompt-first product and NoorQuran architecture

Neutron starts with a prompt that generates an editable, runnable system graph. Users ask topology questions, describe failures and repairs by name, and compare reproducible runs with explanations linked to trace events and metrics. The full conversational workflow is the hackathon deliverable. Simulation coverage grows to include asynchronous messaging and parallel flows; each modeled behavior requires explicit deterministic semantics. Use route-private components, feature entry points for cross-route reuse, shared contracts and isolated adapters. Keep domain execution client-capable for reproducible local experiments.

## ADR-014: Background delivery and generated workflow views

Approval retains the full generated proposal in the workbench. The overview and each workflow have their own editable draft and canvas layout for the current session. Switching views clears the current comparison so its runs use the same graph.

Engine 1.2 acknowledges successful publication after broker processing. A queue assigns one worker edge round-robin per job. A topic schedules one independent delivery per subscriber. Queue capacity bounds pending deliveries; topic admission reserves room for every subscriber atomically. Dispatch waits through a scheduled consumer outage. Once dispatched, normal attempt deadlines, retries and worker capacity apply. Outstanding work drains after arrivals stop. Peak backlog counts pending deliveries across brokers and excludes in-flight work. Repeated producer attempts can publish duplicates.

Generation uses Gemini 4 Hydrogen and the full diagram catalog. The preview offers the overview and named gateway-rooted workflows. Diagram-only components can appear in either view; execution reports which components still require models.

## ADR-015: Resolve named edit targets before inference

The application resolves service names, IDs, and dependency endpoints against the active canvas draft. Other workflows remain separate drafts. The model receives settings for one resolved target and its output must pass the existing command validator. Plain named breaker toggles use the same preview and approval flow with deterministic defaults.

Edit responses can omit the already resolved target ID. The application attaches it before command validation. If a response supplies an ID, it must still match the resolved target.

## ADR-016: Matched outage and repair experiments

Named outage prompts default to simulation time zero and can specify a start time. Repair removes the named service's scheduled outages. The comparison changes only that service's outage schedule, preserving the workload, seed, graph settings, and other outages. Breaker mitigation continues to use the original comparison flow.

## ADR-017: Run-scoped evidence citations

Cloud explanations receive measured metrics, scenario hashes, relevant settings, and a deterministic sample of trace events from the completed runs. Event IDs are scoped to their run label. Each claim needs at least one citation and every citation must resolve inside the sent bundle. The UI displays the original metric values and event details next to the advisory text and retains the deterministic comparison and trace if the response fails validation.

The explanation panel also summarizes measured outcomes by run label. The first recorded root success after scheduled outages helps distinguish recovery within a faulted run from a separate repaired run.

## ADR-018: Seeded cache lookups

Engine 1.3 samples hits per request and Cache node so comparisons and retries preserve lookup decisions. A successful lookup records a hit or miss after local processing. Hits skip downstream calls, while misses follow the ordinary dependency path.

## ADR-019: Round-robin routing and ordered failover

Engine 1.4 uses downstream edge order as routing order. A Load Balancer dispatches once per lookup, while a Regional Router exhausts each edge's policy before trying the next target. The inspector shows route order, and recorded selections and failovers carry a target ID.

## ADR-020: Parallel branches and explicit Join continuation

Engine 1.5 starts all non-Join edges of a Parallel Fan-out at the same virtual time. An optional direct Join edge runs once after all branches succeed or its configured success quorum is reached. An early quorum leaves outstanding calls running under their original edge policies. If the threshold is missed after all branches finish, the fan-out returns the first unsuccessful outcome it received.

## ADR-021: Ordered Event Stream consumption

Engine 1.6 models one partition per Event Stream and one cursor per connected Worker. A record remains retained until every consumer has advanced past it. Each consumer processes one record at a time and advances after a terminal delivery outcome, including an exhausted retry policy. Retention is capacity-bound and includes in-flight records. Peak lag counts records from the slowest cursor to the end of the partition. Consumer groups with multiple instances and replay are outside this model.

## ADR-022: Object transfer timing

Engine 1.7 models one configured read or write operation per Object Storage node. Successful local processing includes service latency plus transfer time at the configured per-operation throughput. Failed attempts only use service latency. Each transfer holds a service slot and uses its configured throughput independently. Completed operation counters include late successful transfers, while request outcomes follow caller deadlines. The model has no stored object contents or shared bandwidth pool.

## ADR-023: Asynchronous read replicas

Engine 1.8 treats completed calls to a linked primary Database as writes. A primary supplies committed versions to each replica after its configured delay. Application pauses while the replica is offline, and queued commits can apply after recovery even if the primary is unavailable. Reads compare the local version to the primary's committed version at the time the read completes. The replica-to-primary edge describes replication and does not make a synchronous call.

## ADR-024: Replica Pool admission and routing

Engine 1.9 uses explicit Service nodes as instances, each with its own concurrency, queue, and outage schedule. The pool excludes offline and full instances, then minimizes queue length plus the fraction of active slots. Connection-order round robin breaks ties. The chosen edge's deadline and retries apply to that instance. Pool rejection metrics distinguish an outage of every instance from insufficient online capacity.

## ADR-025: Deterministic shard ownership

Engine 1.10 cycles through a configurable synthetic key space and hashes each key with the workload seed and store ID. The hash selects one Database dependency in connection order. Partition outages leave ownership fixed, so retries use the same edge and other partitions keep serving their keys. Changing the partition count or connection order can remap keys. The model does not store per-key data.

## ADR-026: CDN edge hits and origin misses

Engine 1.11 reuses seeded Cache sampling for CDN nodes. A CDN has one origin and defaults to a 90% hit probability. Hits return after local processing; misses follow the origin edge's timeout, retries, and breaker. An outage of the CDN itself prevents lookups. CDN counters are separate from Cache counters. The model has no geographic routing, object contents, or expiry.

## ADR-027: Fixed-window admission and scheduled jobs

Engine 1.12 measures each limiter's budget at local processing completion against windows anchored to virtual time zero. A Scheduler triggers from virtual time zero until the workload horizon and has separate completion counters. Its incoming gateway link is diagram metadata. Brokers send terminal delivery failures to an optional bounded Dead Letter Queue without synchronously calling it. Dead letters remain retained for the run and drop when the destination is full or offline.

## ADR-028: Local and account project libraries

The versioned project document preserves original graphs, edited workflow drafts, layouts, and up to 60 conversation entries. Project imports validate structure and graph safety while allowing unfinished drafts. Guest saves use browser storage. Signed-in saves write only to the user's Firestore collection after an explicit Save. Completed run traces remain in the current session.

## ADR-029: Independent outage duration and workload horizon

Outages may end after workload arrivals stop. The workload and outage end are bounded at seven days of virtual time, with at most 10,000 workload arrivals or scheduled triggers per category and the existing engine event cap. Fractional arrival rates allow multi-day scenarios with bounded work. Service latency and edge timeouts retain their independent per-call limits.

## ADR-030: Evidence-checked cloud explanation fallback

Run Chat requests Gemini 3.8 Flash first and retries with Gemini 3.5 Flash-Lite for model availability, request, or citation failures. Each answer must pass the same evidence validation. Shared authorization and configuration failures surface directly. Measured outcomes remain available in the chat.

## ADR-031: Trace-first answers for routine failure questions

Run Chat answers routine failure questions from completed snapshots. The application groups observed failure events by component or edge using matching unsuccessful request outcomes. Cloud prompts receive the same bounded groups and representative event IDs. If cloud inference fails, Run Chat shows the measured explanation with cloud diagnostics available on demand.

## ADR-032: Project context in Run Chat

Cloud questions include workflow topology, active draft settings, selected conversation history, applied changes, and sampled evidence from the current comparison and recent completed runs. Applied changes persist with the project. Historical evidence stays in the session and carries the view and change number from execution. Project citations resolve only against the supplied context. Measured claims cite run metrics or trace events.

## ADR-033: Conversational project answers

Run Chat asks Gemini to answer in natural prose using named topology and settings for all views, applied changes, selected conversation, and relevant completed runs. Hypothetical designs can be discussed before simulation. Metrics and traces remain in the request to ground measured outcomes. This supersedes the chat citation requirement and the rules-based first response in ADR-017, ADR-030, ADR-031, and ADR-032. When cloud inference fails, supported design and trace questions use local project data.
