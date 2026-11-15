import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PracticeControls } from "../components/PracticeControls";
import { QuestionCard } from "../components/QuestionCard";
import { ScenarioFlow } from "../components/ScenarioFlow";
import { DEFAULT_PATH_ID } from "../content/paths";
import { getTopics, loadPracticeItemsForTopic } from "../lib/data";
import { useProgress } from "../lib/hooks/useProgress";
import { useReviewQueue } from "../lib/hooks/useReviewQueue";
import type {
  PathId,
  PracticeFilters,
  PracticeItem,
  SmartMode,
  StudyMode,
} from "../lib/types";

export function PracticePage() {
  const [searchParams] = useSearchParams();
  const topics = getTopics();
  const { progress, stats, recordReview, setCurrentPath } = useProgress();
  const [mode, setMode] = useState<StudyMode>(
    (searchParams.get("mode") as StudyMode) || "questions",
  );
  const [topic, setTopic] = useState<string | undefined>(searchParams.get("topic") || undefined);
  const [pageId, setPageId] = useState<string | undefined>(
    searchParams.get("page") || undefined,
  );
  const [path, setPath] = useState<PathId | undefined>(
    ((searchParams.get("path") as PathId) || DEFAULT_PATH_ID),
  );
  const [smartMode, setSmartMode] = useState<SmartMode>(
    (searchParams.get("smartMode") as SmartMode) || "review-due",
  );
  const [strictMode, setStrictMode] = useState(searchParams.get("strictMode") === "true");
  const [autoAdvance, setAutoAdvance] = useState(searchParams.get("autoAdvance") !== "false");
  const [items, setItems] = useState<PracticeItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const nextMode = searchParams.get("mode") as StudyMode | null;
    const nextTopic = searchParams.get("topic");
    const nextPageId = searchParams.get("page");
    const nextPath = searchParams.get("path") as PathId | null;
    const nextSmartMode = searchParams.get("smartMode") as SmartMode | null;
    setMode(nextMode ?? "questions");
    setTopic(nextTopic || undefined);
    setPageId(nextPageId || undefined);
    setPath(nextPath ?? DEFAULT_PATH_ID);
    setSmartMode(nextSmartMode ?? "review-due");
    setStrictMode(searchParams.get("strictMode") === "true");
    setAutoAdvance(searchParams.get("autoAdvance") !== "false");
  }, [searchParams]);

  useEffect(() => {
    let cancelled = false;

    async function loadItems() {
      setLoading(true);
      const topicSlugs = topic ? [topic] : topics.map((entry) => entry.slug);
      const banks = await Promise.all(
        topicSlugs.map((slug) => loadPracticeItemsForTopic(slug)),
      );

      if (!cancelled) {
        setItems(banks.flat());
        setLoading(false);
      }
    }

    void loadItems();

    return () => {
      cancelled = true;
    };
  }, [topic, topics]);

  const filters = useMemo<PracticeFilters>(
    () => ({
      mode,
      topic,
      pageId,
      path,
      smartMode,
      includeDrafts: false,
    }),
    [mode, pageId, path, smartMode, topic],
  );

  const queueState = useReviewQueue(items, filters, progress);

  const currentItem = queueState.currentItem;

  const handlePathChange = (nextPath?: PathId) => {
    setPath(nextPath);
    if (nextPath) {
      setCurrentPath(nextPath);
    }
  };

  const handleScore = (score: 1 | 2 | 3 | 4 | 5, draftAnswer?: string) => {
    if (!currentItem) {
      return;
    }

    recordReview(currentItem.id, score, {
      type: currentItem.kind,
      topicSlug: currentItem.topic,
      pageId: currentItem.pageId,
      draftAnswer,
    });

    if (autoAdvance) {
      queueState.next();
    }
  };

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Practice
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Questions and scenarios
        </h1>
        <p className="text-sm leading-6 text-slate-400">
          Work one item at a time, commit your first answer before reveal, and
          keep the queue aligned to the path you care about right now.
        </p>
        {pageId ? (
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Focused page: {pageId}
          </p>
        ) : null}
      </header>

      <PracticeControls
        mode={mode}
        topic={topic}
        path={path}
        smartMode={smartMode}
        strictMode={strictMode}
        autoAdvance={autoAdvance}
        topics={topics}
        onModeChange={setMode}
        onTopicChange={setTopic}
        onPathChange={handlePathChange}
        onSmartModeChange={setSmartMode}
        onStrictModeChange={setStrictMode}
        onAutoAdvanceChange={setAutoAdvance}
      />

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Queue</p>
          <p className="mt-2 text-xl font-semibold text-white">{queueState.stats.total}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Due</p>
          <p className="mt-2 text-xl font-semibold text-white">{queueState.stats.due}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Streak</p>
          <p className="mt-2 text-xl font-semibold text-white">{stats.streak}</p>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          Loading practice items...
        </div>
      ) : null}

      {!loading && !currentItem ? (
        <div className="space-y-3 rounded-3xl border border-slate-800 bg-slate-900/70 p-6 text-sm leading-6 text-slate-300">
          <p className="text-lg font-semibold text-white">No items in this queue.</p>
          <p>
            Broaden the filters, switch smart mode, or reset to all topics to
            pull more material into the current session.
          </p>
        </div>
      ) : null}

      {!loading && currentItem?.kind === "question" ? (
        <QuestionCard
          item={currentItem}
          strictMode={strictMode}
          autoAdvance={autoAdvance}
          onScore={handleScore}
        />
      ) : null}

      {!loading && currentItem?.kind === "followup" ? (
        <ScenarioFlow
          item={currentItem}
          autoAdvance={autoAdvance}
          onScore={handleScore}
        />
      ) : null}

      {currentItem ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm text-slate-400">
          <p>
            Item {queueState.index + 1} of {queueState.queue.length} · {queueState.remaining} remaining
          </p>
          <button
            type="button"
            onClick={queueState.skip}
            className="rounded-full border border-slate-700 px-3 py-1.5 text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
          >
            Skip
          </button>
        </div>
      ) : null}
    </section>
  );
}
