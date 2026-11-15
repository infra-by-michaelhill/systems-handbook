import { useTutorSession } from "../lib/hooks/useTutorSession";
import { tutorContextSummary } from "../lib/tutor";
import type { TutorContext } from "../lib/types";
import { TutorComposer } from "./TutorComposer";
import { TutorMessageList } from "./TutorMessageList";

interface TutorPanelProps {
  context: TutorContext | null;
  suggestedPrompts?: string[];
}

export function TutorPanel({ context, suggestedPrompts = [] }: TutorPanelProps) {
  const { enabled, messages, loading, error, sendMessage } = useTutorSession(context);

  if (!enabled || !context) {
    return null;
  }

  return (
    <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900/80 p-5 shadow-[0_18px_60px_rgba(2,6,23,0.35)]">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Tutor
        </p>
        <p className="text-sm leading-6 text-slate-400">{tutorContextSummary(context)}</p>
      </header>

      {suggestedPrompts.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {suggestedPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendMessage(prompt)}
              disabled={loading}
              className="rounded-full border border-slate-700 px-3 py-2 text-xs text-slate-200 transition hover:border-sky-500 hover:text-sky-300 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-500"
            >
              {prompt}
            </button>
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-rose-900/50 bg-rose-950/30 p-4 text-sm text-rose-200">
          {error}
        </div>
      ) : null}

      <TutorMessageList messages={messages} loading={loading} />
      <TutorComposer loading={loading} onSend={sendMessage} />
    </section>
  );
}
