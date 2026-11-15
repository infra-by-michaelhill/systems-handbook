import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { handbookPathFromPagePath } from "../lib/handbook";
import { PracticeAnswerTutor } from "./PracticeAnswerTutor";
import type { PracticeFollowUpItem, ReviewScore } from "../lib/types";

interface ScenarioFlowProps {
  item: PracticeFollowUpItem;
  autoAdvance: boolean;
  onScore: (score: ReviewScore, draftAnswer?: string) => void;
}

export function ScenarioFlow({ item, autoAdvance, onScore }: ScenarioFlowProps) {
  const [notes, setNotes] = useState("");
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setNotes("");
    setRevealed(false);
  }, [item.id]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Enter" && !revealed) {
        event.preventDefault();
        setRevealed(true);
      }

      if (!revealed) {
        return;
      }

      if (["1", "2", "3", "4", "5"].includes(event.key)) {
        event.preventDefault();
        onScore(Number(event.key) as ReviewScore, notes.trim() || undefined);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notes, onScore, revealed]);

  return (
    <article className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-5 shadow-[0_18px_60px_rgba(2,6,23,0.45)]">
      <header className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-sky-400">
              {item.scenarioMode === "command-first" ? "Command-first" : "Analysis"} scenario
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {item.scenarioTitle}
            </h2>
          </div>
          <span className="rounded-full border border-slate-700 px-2 py-1 text-xs text-slate-300">
            {item.followUpIndex}/{item.followUpTotal}
          </span>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm leading-6 text-slate-300">
          {item.scenarioContext}
        </div>
      </header>

      <section className="space-y-2">
        <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Follow-up</p>
        <p className="text-lg font-medium text-white">{item.prompt}</p>
        {item.hint ? <p className="text-sm text-slate-400">Hint: {item.hint}</p> : null}
      </section>

      <label className="block space-y-2">
        <span className="text-sm font-medium text-slate-200">
          {item.scenarioMode === "command-first" ? "Commands and signals" : "Notes"}
        </span>
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={5}
          placeholder={
            item.scenarioMode === "command-first"
              ? "Write the first commands, signals, and comparisons you would make."
              : "Write the diagnosis frame, narrowing logic, and likely next checks."
          }
          className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-500"
        />
      </label>

      {!revealed ? (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
        >
          Reveal expected answer
        </button>
      ) : (
        <div className="space-y-4">
          <section className="rounded-2xl border border-emerald-900/50 bg-emerald-950/30 p-4">
            <p className="text-xs uppercase tracking-[0.18em] text-emerald-400">Answer</p>
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-200">
              {item.answer}
            </p>
          </section>

          {item.expectedSignals?.length ? (
            <section className="space-y-2">
              <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
                Expected Signals
              </p>
              <ul className="space-y-2 text-sm text-slate-300">
                {item.expectedSignals.map((signal) => (
                  <li
                    key={signal}
                    className="rounded-2xl border border-slate-800 bg-slate-950/80 px-3 py-2"
                  >
                    {signal}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {item.answerChecklist?.length ? (
            <section className="space-y-2">
              <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
                Checklist
              </p>
              <ul className="space-y-2 text-sm text-slate-300">
                {item.answerChecklist.map((entry) => (
                  <li
                    key={entry}
                    className="rounded-2xl border border-slate-800 bg-slate-950/80 px-3 py-2"
                  >
                    {entry}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="space-y-2">
            <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Source</p>
            <div className="flex flex-wrap gap-2">
              <Link
                to={handbookPathFromPagePath(item.pagePath)}
                className="rounded-full border border-sky-800 px-3 py-2 text-sm text-sky-300 transition hover:border-sky-500 hover:text-sky-200"
              >
                Read source page
              </Link>
            </div>
          </section>

          <PracticeAnswerTutor item={item} />

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-200">Score this follow-up</p>
              <p className="text-xs text-slate-500">
                {autoAdvance ? "Scores advance immediately." : "Score to save progress."}
              </p>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => onScore(score as ReviewScore, notes.trim() || undefined)}
                  className="rounded-2xl border border-slate-700 bg-slate-950 px-0 py-3 text-sm font-semibold text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                >
                  {score}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </article>
  );
}
