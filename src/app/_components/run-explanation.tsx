"use client";

import { useEffect, useRef, useState } from "react";
import { explainRun } from "@/adapters/ai/explain-run";
import type { RunSeries } from "@/application/compare-scenario";
import { buildRunEvidence, readRunExplanation, summarizeComparison } from "@/application/run-evidence";
import type { ConversationEntry } from "@/application/projects";

type Response = {
  context: number;
  comparison: string[];
  question: string;
  status: "waiting" | "unavailable" | "ready";
  answer?: {
    claims: ReturnType<typeof readRunExplanation>;
    source: string;
    elapsedMs: number;
  };
};

export default function RunExplanation({ series, context, onConversation, onClose }: {
  series: RunSeries; context: number; onConversation: (entry: ConversationEntry) => void; onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Response[]>([]);
  const thread = useRef<HTMLDivElement>(null);
  const hasRun = Boolean(series.Baseline || series.Faulted || series.Mitigated || series.Repaired);
  const waiting = turns.at(-1)?.status === "waiting";
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [turns]);

  async function submit() {
    const prompt = question.trim();
    if (!prompt || waiting || !hasRun) return;
    onConversation({ role: "user", text: prompt });
    const turn: Response = { context, comparison: summarizeComparison(series), question: prompt, status: "waiting" };
    setTurns(previous => [...previous.slice(-19), turn]);
    setQuestion("");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const evidence = await buildRunEvidence(series);
      const result = await Promise.race([
        explainRun(prompt, evidence, turns.filter(item => item.context === context && item.answer).slice(-3)
          .map(item => ({ question: item.question, answer: item.answer!.claims.map(claim => claim.text).join("\n") }))),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Cloud explanation timed out.")), 20000);
        }),
      ]);
      const claims = readRunExplanation(JSON.parse(result.text), evidence);
      onConversation({ role: "assistant", text: claims.map(claim => claim.text).join("\n") });
      setTurns(previous => previous.map(item => item === turn
        ? { ...turn, status: "ready", answer: { claims, source: result.source, elapsedMs: result.elapsedMs } } : item));
    } catch {
      setTurns(previous => previous.map(item => item === turn ? { ...turn, status: "unavailable" } : item));
    } finally {
      clearTimeout(timer);
    }
  }

  return <section className="run-explanation" aria-label="Explain runs">
    <header className="chat-heading"><div><h2>Run chat</h2><p>{hasRun ? "Grounded in your latest run results" : "Available after your first simulation"}</p></div>
      <button type="button" aria-label="Close run chat" onClick={onClose}>×</button></header>
    <div ref={thread} className="chat-thread" role="log" aria-label="Run conversation">
      {!turns.length && <div className="chat-empty"><strong>Ask about your simulation</strong>
        <p>{hasRun ? "Compare outcomes or follow an unexpected result back to the trace." : "Run the simulation to start asking questions about latency, failures, and recovery."}</p>
        {hasRun && <button type="button" onClick={() => setQuestion("What happened in these runs?")}>What happened in these runs?</button>}
      </div>}
      {turns.map((turn, index) => <article className="chat-turn" key={index}>
      <p className="chat-question">{turn.question}</p>
      <div className="chat-answer">
      {(!hasRun || turn.context !== context) && <p className="chat-source">Previous run context</p>}
      {turn.status === "waiting" && <p>Waiting for cloud Gemini…</p>}
      {turn.status === "unavailable" && <p>Cloud explanation unavailable. The run comparison and trace show the measured results.</p>}
      {turn.answer && <>
        <p className="chat-source">Observed source {turn.answer.source} · {turn.answer.elapsedMs} ms</p>
        <ul className="chat-claims">{turn.answer.claims.map((claim, index) => <li key={index}>
          <p>{claim.text}</p>
          <details><summary>Evidence ({claim.metrics.length + claim.events.length})</summary>
          <ul>
            {claim.metrics.map(metric => <li key={metric.ref}>{metric.ref} = {metric.value ?? "n/a"}</li>)}
            {claim.events.map(event => <li key={event.ref}>{event.ref} · {event.timeMs} ms · {event.kind} · {event.nodeId}
              {(event.routeTargetId || event.streamConsumerId) && ` → ${event.routeTargetId ?? event.streamConsumerId}`}
              {event.replicaVersion !== undefined && ` · replica v${event.replicaVersion} / primary v${event.primaryVersion}`}
              {event.shardKey !== undefined && ` · key ${event.shardKey}`}
              {event.streamOffset !== undefined && ` · offset ${event.streamOffset}`}{event.outcome ? ` · ${event.outcome}` : ""}</li>)}
          </ul>
          </details>
        </li>)}</ul>
      </>}
      {turn.status !== "waiting" && turn.comparison.length > 0 && <details open><summary>Measured outcomes</summary>
        <ul>{turn.comparison.map(line => <li key={line}>{line}</li>)}</ul></details>}
      </div>
      </article>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <input aria-label="Question about these runs" placeholder="Ask a question about these runs…" value={question} maxLength={500}
        disabled={!hasRun} onChange={event => setQuestion(event.target.value)} />
      <button className="primary-action" disabled={!hasRun || !question.trim() || waiting}>Ask cloud Gemini</button>
    </form>
    <small>Shares your question and selected run evidence with Gemini.</small>
  </section>;
}
