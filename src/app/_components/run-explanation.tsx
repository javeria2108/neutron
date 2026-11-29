"use client";

import { useEffect, useRef, useState } from "react";
import { explainRun } from "@/adapters/ai/explain-run";
import type { RunSeries } from "@/application/compare-scenario";
import { buildRunEvidence, explainMeasuredRun, isRoutineFailureQuestion, type readRunExplanation, summarizeComparison } from "@/application/run-evidence";
import type { ConversationEntry, Project } from "@/application/projects";
import { buildProjectChatContext, explainProjectDesign, isArchitectureOverviewQuestion, type ProjectRun } from "@/application/project-chat";

type Response = {
  context: number;
  comparison: string[];
  question: string;
  status: "waiting" | "ready";
  issue?: string;
  answer?: {
    claims: ReturnType<typeof readRunExplanation>;
    source: string;
    elapsedMs?: number;
    model?: string;
  };
};

export default function RunExplanation({ series, context, onConversation, onClose, projectSnapshot, getRunHistory, runMatchesDraft }: {
  series: RunSeries; context: number; onConversation: (entry: ConversationEntry) => void; onClose: () => void;
  projectSnapshot: () => Project; getRunHistory: () => Promise<(ProjectRun | null)[]>; runMatchesDraft: boolean;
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
    if (!prompt || waiting) return;
    const snapshot = projectSnapshot();
    const project = buildProjectChatContext(snapshot, prompt, runMatchesDraft);
    onConversation({ role: "user", text: prompt });
    const turn: Response = { context, comparison: summarizeComparison(series), question: prompt, status: "waiting" };
    setTurns(previous => [...previous.slice(-19), turn]);
    setQuestion("");
    function complete(answer: NonNullable<Response["answer"]>, issue?: string) {
      onConversation({ role: "assistant", text: answer.claims.map(claim => claim.text).join("\n") });
      setTurns(previous => previous.map(item => item === turn ? { ...turn, status: "ready", answer, issue } : item));
    }
    if (isArchitectureOverviewQuestion(prompt)) {
      complete({ source: "Project records", claims: explainProjectDesign(snapshot, prompt) });
      return;
    }
    const otherViewNamed = project.views.some(view => !view.active && view.name !== "Overview" &&
      prompt.toLowerCase().includes(view.name.toLowerCase()));
    if (hasRun && !otherViewNamed && isRoutineFailureQuestion(prompt)) {
      complete({ source: "Simulation trace", claims: explainMeasuredRun(prompt, series) });
      return;
    }
    try {
      const [currentEvidence, archived] = await Promise.all([buildRunEvidence(series), getRunHistory()]);
      const history = archived.filter(entry => entry !== null);
      const result = await explainRun(prompt, [...currentEvidence, ...history.map(entry => entry.evidence)], project,
        history.map(({ label, view, afterChange }) => ({ label, view, afterChange })));
      const { claims, source, elapsedMs, model } = result;
      complete({ claims, source, elapsedMs, model });
    } catch (error) {
      const active = project.views.find(view => view.active)!;
      const change = project.approvedChanges.at(-1);
      const claims = hasRun ? explainMeasuredRun(prompt, series) : [{
        text: `${active.name} contains ${active.components.length} components and ${active.connections.length} connections.`,
        context: [{ ref: active.ref, text: active.name }], metrics: [], events: [],
      }, ...(change ? [{
        text: `Latest applied change in ${change.view}: ${change.text}`,
        context: [{ ref: change.ref, text: change.view }], metrics: [], events: [],
      }] : [])];
      complete({ source: hasRun ? "Simulation trace" : "Project records", claims },
        error instanceof Error ? error.message : "Cloud request failed.");
    }
  }

  return <section className="run-explanation" aria-label="Explain runs">
    <header className="chat-heading"><div><h2>Run chat</h2><p>Project designs, changes, and run evidence</p></div>
      <button type="button" aria-label="Close run chat" onClick={onClose}>×</button></header>
    <div ref={thread} className="chat-thread" role="log" aria-label="Run conversation">
      {!turns.length && <div className="chat-empty"><strong>Ask about this project</strong>
        <p>{hasRun ? "Ask what changed, compare outcomes, or follow an unexpected result back to the trace." : "Ask how the design works. Run a simulation to ask about measured outcomes."}</p>
        {hasRun && <button type="button" onClick={() => setQuestion("What happened in these runs?")}>What happened in these runs?</button>}
      </div>}
      {turns.map((turn, index) => <article className="chat-turn" key={index}>
      <p className="chat-question">{turn.question}</p>
      <div className="chat-answer">
      {turn.context !== context && <p className="chat-source">Previous run context</p>}
      {turn.status === "waiting" && <p>Waiting for cloud Gemini…</p>}
      {turn.answer && <>
        <p className="chat-source">{turn.answer.model
          ? `Observed source ${turn.answer.source} · ${turn.answer.model} · ${turn.answer.elapsedMs} ms`
          : turn.answer.source === "Project records" ? "Based on project records" : "Based on the simulation trace"}</p>
        <ul className="chat-claims">{turn.answer.claims.map((claim, index) => <li key={index}>
          <p>{claim.text}</p>
          <details><summary>Evidence ({claim.metrics.length + claim.events.length + claim.context.length})</summary>
          <ul>
            {claim.context.map(item => <li key={item.ref}>{item.ref} · {item.text}</li>)}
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
      {turn.issue && <details><summary>Cloud request details</summary><p className="chat-source">{turn.issue}</p></details>}
      </div>
      </article>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <input aria-label="Question about these runs" placeholder="Ask about the design, changes, or runs…" value={question} maxLength={500}
        onChange={event => setQuestion(event.target.value)} />
      <button className="primary-action" disabled={!question.trim() || waiting}>Ask Run Chat</button>
    </form>
    <small>Some questions send your design, recent chat, approved changes, and selected run evidence to Gemini.</small>
  </section>;
}
