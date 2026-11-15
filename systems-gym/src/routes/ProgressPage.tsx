import { useEffect, useMemo, useState } from "react";
import { getStudyPath, STUDY_PATHS } from "../content/paths";
import { getContentManifest, loadAllLessonScripts, loadPracticeItemsForTopic } from "../lib/data";
import { useProgress } from "../lib/hooks/useProgress";
import type { LessonScript, PracticeItem } from "../lib/types";

function formatPercent(value: number) {
  return `${Math.round(value)}%`;
}

function MiniBars({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  return (
    <svg viewBox="0 0 160 48" className="h-12 w-full">
      {values.map((value, index) => {
        const height = Math.max((value / max) * 40, value > 0 ? 4 : 0);
        return (
          <rect
            key={`${index}-${value}`}
            x={index * 22 + 4}
            y={44 - height}
            width={14}
            height={height}
            rx={4}
            className="fill-sky-500"
          />
        );
      })}
    </svg>
  );
}

export function ProgressPage() {
  const {
    progress,
    stats,
    exportProgressJson,
    importProgressJson,
    resetAllProgress,
    getMasteryLevel,
  } = useProgress();
  const manifest = getContentManifest();
  const [items, setItems] = useState<PracticeItem[]>([]);
  const [lessons, setLessons] = useState<LessonScript[]>([]);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");

  useEffect(() => {
    const topics = manifest.topics.map((topic) => topic.slug);
    void Promise.all(topics.map((topic) => loadPracticeItemsForTopic(topic))).then((banks) => {
      setItems(banks.flat());
    });
    void loadAllLessonScripts().then(setLessons);
  }, [manifest.topics]);

  const reviewedPages = useMemo(() => {
    return new Set(Object.values(progress.items).map((item) => item.pageId));
  }, [progress.items]);

  const topicCoverage = useMemo(() => {
    return manifest.topics.map((topic) => {
      const total = topic.pages.length;
      const reviewed = topic.pages.filter((page) => reviewedPages.has(page.id)).length;
      return {
        slug: topic.slug,
        name: topic.name,
        reviewed,
        total,
        percent: total ? (reviewed / total) * 100 : 0,
      };
    });
  }, [manifest.topics, reviewedPages]);

  const pathCoverage = useMemo(() => {
    return STUDY_PATHS.map((path) => {
      const covered = path.pagePaths.filter((pagePath) =>
        Array.from(reviewedPages).some((pageId) => {
          const page = manifest.topics.flatMap((topic) => topic.pages).find((entry) => entry.id === pageId);
          return page?.path === pagePath;
        }),
      ).length;
      return {
        path,
        covered,
        total: path.pagePaths.length,
        percent: path.pagePaths.length ? (covered / path.pagePaths.length) * 100 : 0,
      };
    });
  }, [manifest.topics, reviewedPages]);

  const weakestItems = useMemo(() => {
    return items
      .filter((item) => progress.items[item.id]?.history.length)
      .map((item) => {
        const state = progress.items[item.id];
        const average =
          state.history.reduce((sum, entry) => sum + entry.score, 0) / state.history.length;
        return {
          item,
          average,
          mastery: getMasteryLevel(state),
        };
      })
      .sort((a, b) => a.average - b.average)
      .slice(0, 5);
  }, [getMasteryLevel, items, progress.items]);

  const lessonRows = useMemo(() => {
    return lessons.map((lesson) => {
      const state = progress.lessonProgress[lesson.id];
      return {
        lesson,
        completed: state?.completed ?? false,
        playCount: state?.playCount ?? 0,
        lastPosition: state?.lastPosition ?? 0,
      };
    });
  }, [lessons, progress.lessonProgress]);

  const weeklyActivity = useMemo(() => {
    const buckets = Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const iso = date.toISOString().split("T")[0];
      return {
        label: date.toLocaleDateString(undefined, { weekday: "short" }),
        count: Object.values(progress.items).reduce((sum, item) => {
          return sum + item.history.filter((entry) => entry.date.startsWith(iso)).length;
        }, 0),
      };
    });
    return buckets;
  }, [progress.items]);

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Progress
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Study dashboard
        </h1>
      </header>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Reviewed
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">{stats.totalReviewed}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Streak
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">{stats.streak}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Due Today
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">{stats.dueToday}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Avg Score
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">{stats.averageScore.toFixed(1)}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-slate-500">7-Day Activity</p>
            <p className="mt-1 text-sm text-slate-400">
              Derived from review history without separate session telemetry.
            </p>
          </div>
          <div className="text-right text-sm text-slate-300">
            Current path: {getStudyPath(progress.preferences.currentPath).title}
          </div>
        </div>
        <div className="mt-4">
          <MiniBars values={weeklyActivity.map((day) => day.count)} />
          <div className="mt-2 flex justify-between text-xs text-slate-500">
            {weeklyActivity.map((day) => (
              <span key={day.label}>{day.label}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="text-lg font-semibold text-white">Topic Coverage</h2>
          <div className="mt-3 space-y-3">
            {topicCoverage.map((topic) => (
              <div key={topic.slug}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-200">{topic.name}</span>
                  <span className="text-slate-400">
                    {topic.reviewed}/{topic.total} · {formatPercent(topic.percent)}
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-800">
                  <div
                    className="h-2 rounded-full bg-sky-500"
                    style={{ width: `${topic.percent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h2 className="text-lg font-semibold text-white">Path Coverage</h2>
          <div className="mt-3 space-y-3">
            {pathCoverage.map((entry) => (
              <div key={entry.path.id}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-200">{entry.path.title}</span>
                  <span className="text-slate-400">
                    {entry.covered}/{entry.total} · {formatPercent(entry.percent)}
                  </span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-800">
                  <div
                    className="h-2 rounded-full bg-emerald-500"
                    style={{ width: `${entry.percent}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-lg font-semibold text-white">Weakest Items</h2>
        <div className="mt-3 space-y-3">
          {weakestItems.length === 0 ? (
            <p className="text-sm text-slate-400">No scored items yet.</p>
          ) : (
            weakestItems.map(({ item, average, mastery }) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">{item.pageTitle}</p>
                    <p className="mt-1 text-sm text-slate-400">{item.prompt}</p>
                  </div>
                  <div className="text-right text-xs text-slate-400">
                    <div>{average.toFixed(1)} avg</div>
                    <div>{mastery}</div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-lg font-semibold text-white">Lesson Progress</h2>
        <div className="mt-3 space-y-3">
          {lessonRows.map((row) => (
            <div
              key={row.lesson.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <div>
                <p className="text-sm font-medium text-white">{row.lesson.title}</p>
                <p className="mt-1 text-xs text-slate-400">
                  {row.completed ? "Completed" : "In progress"} · Plays {row.playCount} · Saved {Math.round(row.lastPosition)}s
                </p>
              </div>
              <span className="text-xs text-slate-500">{row.lesson.estimatedDuration}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-lg font-semibold text-white">Progress Data</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(exportProgressJson()).catch(() => undefined);
            }}
            className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
          >
            Copy Export JSON
          </button>
          <button
            type="button"
            onClick={() => setImportText(exportProgressJson())}
            className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
          >
            Load Current JSON
          </button>
          <button
            type="button"
            onClick={() => {
              resetAllProgress();
              setImportText("");
              setImportError("");
            }}
            className="rounded-full border border-rose-900/70 px-3 py-2 text-sm text-rose-200 transition hover:border-rose-500 hover:text-rose-100"
          >
            Reset Progress
          </button>
        </div>
        <label className="mt-4 block space-y-2">
          <span className="text-sm font-medium text-slate-200">Import JSON</span>
          <textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            rows={8}
            className="w-full rounded-2xl border border-slate-700 bg-slate-950 px-3 py-3 text-sm text-slate-100 outline-none focus:border-sky-500"
            placeholder="Paste exported progress JSON here."
          />
        </label>
        {importError ? <p className="mt-2 text-sm text-rose-300">{importError}</p> : null}
        <div className="mt-3">
          <button
            type="button"
            onClick={() => {
              try {
                importProgressJson(importText);
                setImportError("");
              } catch {
                setImportError("Import failed. Check that the JSON is valid SysGym progress data.");
              }
            }}
            className="rounded-2xl bg-sky-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            Import Progress
          </button>
        </div>
      </section>
    </section>
  );
}
