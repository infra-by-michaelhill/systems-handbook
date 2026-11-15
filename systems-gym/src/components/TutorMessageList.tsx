import type { TutorMessage } from "../lib/types";

interface TutorMessageListProps {
  messages: TutorMessage[];
  loading: boolean;
}

export function TutorMessageList({ messages, loading }: TutorMessageListProps) {
  if (messages.length === 0 && !loading) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm leading-6 text-slate-400">
        Ask a focused follow-up question to get a contextual explanation.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {messages.map((message) => (
        <div
          key={message.id}
          className={[
            "rounded-2xl border p-4 text-sm leading-6",
            message.role === "assistant"
              ? "border-emerald-900/50 bg-emerald-950/30 text-slate-200"
              : "border-slate-800 bg-slate-950/70 text-slate-300",
          ].join(" ")}
        >
          <p className="mb-2 text-xs uppercase tracking-[0.18em] text-slate-500">
            {message.role === "assistant" ? "Tutor" : "You"}
          </p>
          <p className="whitespace-pre-line">{message.content}</p>
        </div>
      ))}
      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-400">
          Tutor is thinking...
        </div>
      ) : null}
    </div>
  );
}
