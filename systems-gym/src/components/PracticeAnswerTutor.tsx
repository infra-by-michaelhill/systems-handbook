import { useEffect, useMemo, useState } from "react";
import { isTutorEnabled } from "../lib/config";
import { loadHandbookDocument } from "../lib/data";
import { createPracticeTutorContext } from "../lib/tutor-context";
import { TutorPanel } from "./TutorPanel";
import type {
  HandbookDocument,
  PracticeFollowUpItem,
  PracticeQuestionItem,
  TutorContext,
} from "../lib/types";

interface PracticeAnswerTutorProps {
  item: PracticeQuestionItem | PracticeFollowUpItem;
}

const QUESTION_PROMPTS = [
  "Why is this answer right?",
  "Give me a simpler explanation.",
  "What would a weak answer look like?",
];

const SCENARIO_PROMPTS = [
  "Why is this answer right?",
  "What signals confirm this?",
  "What would a weak answer look like?",
];

export function PracticeAnswerTutor({ item }: PracticeAnswerTutorProps) {
  const [document, setDocument] = useState<HandbookDocument | null | undefined>(undefined);
  const tutorEnabled = isTutorEnabled();

  useEffect(() => {
    if (!tutorEnabled) {
      setDocument(null);
    }
  }, [tutorEnabled]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!tutorEnabled) {
        return;
      }
      setDocument(undefined);
      const next = await loadHandbookDocument(item.pageId);
      if (!cancelled) {
        setDocument(next);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [item.pageId, tutorEnabled]);

  const context = useMemo<TutorContext | null>(() => {
    if (!document) {
      return null;
    }

    return createPracticeTutorContext(document, item);
  }, [document, item]);

  const suggestedPrompts = item.kind === "question" ? QUESTION_PROMPTS : SCENARIO_PROMPTS;

  if (!tutorEnabled) {
    return null;
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/65 p-4">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
          Tutor
        </p>
        <p className="mt-2 text-sm leading-6 text-slate-300">
          This tutor builds on the checked-in canonical answer and the full source handbook page.
          Use it to understand why the answer works, not to replace recall.
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
          <span className="rounded-full border border-slate-700 px-2 py-1">{item.pageTitle}</span>
          <span className="rounded-full border border-emerald-900/60 px-2 py-1 text-emerald-300">
            source page loaded
          </span>
        </div>
      </div>

      {document === undefined ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-400">
          Loading tutor context...
        </div>
      ) : document && context ? (
        <TutorPanel context={context} suggestedPrompts={suggestedPrompts} />
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-400">
          Tutor context is unavailable because the source handbook page could not be loaded.
        </div>
      )}
    </section>
  );
}
