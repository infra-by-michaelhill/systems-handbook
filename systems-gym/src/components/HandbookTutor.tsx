import { useState } from "react";
import { isTutorEnabled } from "../lib/config";
import type { TutorHandbookPageContext } from "../lib/types";
import { TutorPanel } from "./TutorPanel";

interface HandbookTutorProps {
  context: TutorHandbookPageContext;
  topicName: string;
}

const SUGGESTED_PROMPTS = [
  "Summarize this page.",
  "Explain the core tradeoff.",
  "Explain this like I'm debugging it.",
];

function TutorContextCard({
  pageTitle,
  topicName,
}: {
  pageTitle: string;
  topicName: string;
}) {
  return (
    <div className="rounded-3xl border border-slate-800 bg-slate-900/75 p-5 shadow-[0_18px_60px_rgba(2,6,23,0.2)]">
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
        Study assistant
      </p>
      <h2 className="mt-2 text-lg font-semibold tracking-tight text-white">{pageTitle}</h2>
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
        <span className="rounded-full border border-slate-700 px-2 py-1">{topicName}</span>
        <span className="rounded-full border border-emerald-900/60 px-2 py-1 text-emerald-300">
          full page context loaded
        </span>
      </div>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        Ask for explanation, clarification, or a deeper tradeoff walkthrough without leaving the
        current page.
      </p>
    </div>
  );
}

export function HandbookTutor({ context, topicName }: HandbookTutorProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!isTutorEnabled()) {
    return null;
  }

  return (
    <>
      <div className="hidden xl:block">
        <div className="space-y-4">
          <TutorContextCard pageTitle={context.pageTitle} topicName={topicName} />
          <TutorPanel context={context} suggestedPrompts={SUGGESTED_PROMPTS} />
        </div>
      </div>

      <div className="xl:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="fixed inset-x-4 bottom-24 z-30 rounded-2xl border border-sky-400/30 bg-slate-900/95 px-4 py-3 text-left shadow-[0_18px_60px_rgba(2,6,23,0.45)] backdrop-blur transition hover:border-sky-400"
        >
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
            Ask tutor
          </p>
          <p className="mt-1 text-sm font-semibold text-white">{context.pageTitle}</p>
          <p className="mt-1 text-xs text-slate-400">Full page context loaded for this handbook page.</p>
        </button>

        {mobileOpen ? (
          <div className="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-sm">
            <button
              type="button"
              aria-label="Close tutor"
              onClick={() => setMobileOpen(false)}
              className="absolute inset-0"
            />
            <div className="absolute inset-x-0 bottom-0 max-h-[78vh] overflow-hidden rounded-t-[2rem] border-t border-slate-800 bg-slate-950">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
                    Tutor
                  </p>
                  <p className="text-sm text-slate-400">{topicName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-full border border-slate-700 px-3 py-2 text-xs text-slate-300 transition hover:border-sky-500 hover:text-sky-300"
                >
                  Close
                </button>
              </div>
              <div className="max-h-[calc(78vh-4.5rem)] overflow-y-auto px-4 py-4 pb-28">
                <div className="space-y-4">
                  <TutorContextCard pageTitle={context.pageTitle} topicName={topicName} />
                  <TutorPanel context={context} suggestedPrompts={SUGGESTED_PROMPTS} />
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
