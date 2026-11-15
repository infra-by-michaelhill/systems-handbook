import { STUDY_PATHS } from "../content/paths";
import type { PathId, SmartMode, StudyMode, TopicMeta } from "../lib/types";

const SMART_MODES: Array<{ value: SmartMode; label: string }> = [
  { value: "review-due", label: "Review Due" },
  { value: "quick-drill", label: "Quick Drill" },
  { value: "fresh-start", label: "Fresh Start" },
  { value: "deep-dive", label: "Deep Dive" },
  { value: "core-path", label: "Core Path" },
  { value: "current-specialization", label: "Current Path" },
];

interface PracticeControlsProps {
  mode: StudyMode;
  topic?: string;
  path?: PathId;
  smartMode: SmartMode;
  strictMode: boolean;
  autoAdvance: boolean;
  topics: TopicMeta[];
  onModeChange: (mode: StudyMode) => void;
  onTopicChange: (topic?: string) => void;
  onPathChange: (path?: PathId) => void;
  onSmartModeChange: (mode: SmartMode) => void;
  onStrictModeChange: (enabled: boolean) => void;
  onAutoAdvanceChange: (enabled: boolean) => void;
}

function selectClasses() {
  return "w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-sky-500";
}

export function PracticeControls({
  mode,
  topic,
  path,
  smartMode,
  strictMode,
  autoAdvance,
  topics,
  onModeChange,
  onTopicChange,
  onPathChange,
  onSmartModeChange,
  onStrictModeChange,
  onAutoAdvanceChange,
}: PracticeControlsProps) {
  return (
    <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex rounded-2xl bg-slate-950/70 p-1">
        {(["questions", "scenarios"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onModeChange(option)}
            className={[
              "flex-1 rounded-xl px-3 py-2 text-sm font-medium transition",
              mode === option
                ? "bg-sky-500 text-slate-950"
                : "text-slate-400 hover:text-slate-100",
            ].join(" ")}
          >
            {option === "questions" ? "Questions" : "Scenarios"}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Mode</span>
          <select
            value={smartMode}
            onChange={(event) => onSmartModeChange(event.target.value as SmartMode)}
            className={selectClasses()}
          >
            {SMART_MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Topic</span>
          <select
            value={topic ?? ""}
            onChange={(event) => onTopicChange(event.target.value || undefined)}
            className={selectClasses()}
          >
            <option value="">All Topics</option>
            {topics.map((topicOption) => (
              <option key={topicOption.slug} value={topicOption.slug}>
                {topicOption.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Path</span>
          <select
            value={path ?? ""}
            onChange={(event) => onPathChange((event.target.value as PathId) || undefined)}
            className={selectClasses()}
          >
            <option value="">All Paths</option>
            {STUDY_PATHS.map((studyPath) => (
              <option key={studyPath.id} value={studyPath.id}>
                {studyPath.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <label className="flex items-center gap-2 rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-300">
          <input
            type="checkbox"
            checked={strictMode}
            onChange={(event) => onStrictModeChange(event.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-sky-500"
          />
          Strict reveal
        </label>
        <label className="flex items-center gap-2 rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-300">
          <input
            type="checkbox"
            checked={autoAdvance}
            onChange={(event) => onAutoAdvanceChange(event.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-sky-500"
          />
          Auto-advance
        </label>
      </div>
    </section>
  );
}
