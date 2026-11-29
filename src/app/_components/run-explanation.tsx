"use client";

import { useEffect, useRef, useState } from "react";
import { explainRun } from "@/adapters/ai/explain-run";
import type { RunSeries } from "@/application/compare-scenario";
import { buildRunEvidence, explainMeasuredRun, isRoutineFailureQuestion } from "@/application/run-evidence";
import type { ConversationEntry, Project } from "@/application/projects";
import { buildProjectChatContext, explainProjectDesign, type ProjectRun } from "@/application/project-chat";

type Response = {
  context: number;
  question: string;
  status: "waiting" | "ready";
  issue?: string;
  answer?: {
    text: string;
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
    const turn: Response = { context, question: prompt, status: "waiting" };
    setTurns(previous => [...previous.slice(-19), turn]);
    setQuestion("");
    function complete(answer: NonNullable<Response["answer"]>, issue?: string) {
      onConversation({ role: "assistant", text: answer.text });
      setTurns(previous => previous.map(item => item === turn ? { ...turn, status: "ready", answer, issue } : item));
    }
    try {
      const [currentEvidence, archived] = await Promise.all([buildRunEvidence(series), getRunHistory()]);
      const history = archived.filter(entry => entry !== null);
      const result = await explainRun(prompt, [...currentEvidence, ...history.map(entry => entry.evidence)], project,
        history.map(({ label, view, afterChange }) => ({ label, view, afterChange })));
      complete(result);
    } catch (error) {
      const design = explainProjectDesign(snapshot, prompt);
      const measured = !design && hasRun && isRoutineFailureQuestion(prompt);
      const answer = design || (measured ? explainMeasuredRun(prompt, series).join("\n\n") : "");
      complete({
        source: measured ? "Simulation trace" : design ? "Project records" : "Unavailable",
        text: answer || "I couldn’t get a reply from Gemini. Try sending your question again.",
      },
        error instanceof Error ? error.message : "Cloud request failed.");
    }
  }

  return <section className="run-explanation" aria-label="Explain runs">
    <header className="chat-heading"><div><h2>Run chat</h2><p>Your architecture, edits, and simulation results</p></div>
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
          : turn.answer.source === "Project records" ? "Based on project records" : turn.answer.source === "Simulation trace" ? "Based on the simulation trace" : "Run chat"}</p>
        <p className="chat-reply">{turn.answer.text}</p>
      </>}
      {turn.issue && <details><summary>Cloud request details</summary><p className="chat-source">{turn.issue}</p></details>}
      </div>
      </article>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <input aria-label="Question about these runs" placeholder="Ask about the design, changes, or runs…" value={question} maxLength={500}
        onChange={event => setQuestion(event.target.value)} />
      <button className="primary-action" disabled={!question.trim() || waiting}>Ask Run Chat</button>
    </form>
    <small>Shares your design, recent chat, applied changes, and selected run data with Gemini.</small>
  </section>;
}
