import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { handbookPathFromPagePath } from "../lib/handbook";
import { PracticeAnswerTutor } from "./PracticeAnswerTutor";
import type { PracticeQuestionItem, ReviewScore } from "../lib/types";

interface QuestionCardProps {
  item: PracticeQuestionItem;
  strictMode: boolean;
  autoAdvance: boolean;
  onScore: (score: ReviewScore, draftAnswer?: string) => void;
}

function formatPageLabel(pagePath: string) {
  return pagePath.replace(".md", "");
}

export function QuestionCard({
  item,
  strictMode,
  autoAdvance,
  onScore,
}: QuestionCardProps) {
  const [draftAnswer, setDraftAnswer] = useState("");
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setDraftAnswer("");
    setRevealed(false);
  }, [item.id]);

  const canReveal = useMemo(() => {
    if (!strictMode) {
      return true;
    }
    return draftAnswer.trim().length > 0;
  }, [draftAnswer, strictMode]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Enter" && !revealed && canReveal) {
        event.preventDefault();
        setRevealed(true);
      }

      if (!revealed) {
        return;
      }

      if (["1", "2", "3", "4", "5"].includes(event.key)) {
        event.preventDefault();
        onScore(Number(event.key) as ReviewScore, draftAnswer.trim() || undefined);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canReveal, draftAnswer, onScore, revealed]);

  return (
    <article className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-5 shadow-[0_18px_60px_rgba(2,6,23,0.45)]">
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-sky-400">
              {item.topic} · {item.pageTitle}
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-white">
              {item.prompt}
            </h2>
          </div>
          <span className="rounded-full border border-slate-700 px-2 py-1 text-xs text-slate-300">
            Difficulty {item.difficulty}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-slate-400">
          {item.tags.map((tag) => (
            <span key={tag} className="rounded-full bg-slate-950/80 px-2 py-1">
              {tag}
            </span>
          ))}
        </div>
      </header>

      <label className="block space-y-2">
        <span className="text-sm font-medium text-slate-200">Your answer</span>
        <textarea
          value={draftAnswer}
          onChange={(event) => setDraftAnswer(event.target.value)}
          rows={strictMode ? 5 : 4}
          placeholder="Write the first principles, commands, or checks you would use."
          className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-500"
        />
      </label>

      {!revealed ? (
        <button
          type="button"
          onClick={() => setRevealed(true)}
          disabled={!canReveal}
          className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
        >
          Reveal answer {strictMode ? "(strict mode)" : ""}
        </button>
      ) : (
        <div className="space-y-4">
          <section className="rounded-2xl border border-emerald-900/50 bg-emerald-950/30 p-4">
            <p className="text-xs uppercase tracking-[0.18em] text-emerald-400">Answer</p>
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-200">
              {item.answer}
            </p>
          </section>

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
            <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Related Pages</p>
            <div className="flex flex-wrap gap-2">
              <Link
                to={handbookPathFromPagePath(item.pagePath)}
                className="rounded-full border border-sky-800 px-2 py-1 text-xs text-sky-300 transition hover:border-sky-500 hover:text-sky-200"
              >
                Read source page
              </Link>
              {item.relatedPages.map((page) => (
                <span
                  key={page}
                  className="rounded-full border border-slate-700 px-2 py-1 text-xs text-slate-300"
                >
                  {formatPageLabel(page)}
                </span>
              ))}
            </div>
          </section>

          <PracticeAnswerTutor item={item} />

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-200">Score this answer</p>
              <p className="text-xs text-slate-500">
                {autoAdvance ? "Scores advance immediately." : "Score to save progress."}
              </p>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => onScore(score as ReviewScore, draftAnswer.trim() || undefined)}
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
