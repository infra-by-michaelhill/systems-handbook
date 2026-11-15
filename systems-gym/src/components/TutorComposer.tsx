import { useState } from "react";

interface TutorComposerProps {
  loading: boolean;
  onSend: (value: string) => void | Promise<void>;
}

export function TutorComposer({ loading, onSend }: TutorComposerProps) {
  const [value, setValue] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || loading) {
      return;
    }
    setValue("");
    await onSend(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <textarea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        rows={4}
        placeholder="Ask a follow-up about the current page or answer."
        className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-sky-500"
      />
      <button
        type="submit"
        disabled={loading || value.trim().length === 0}
        className="w-full rounded-2xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
      >
        Ask tutor
      </button>
    </form>
  );
}
