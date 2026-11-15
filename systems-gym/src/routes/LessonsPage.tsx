import { Link } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { getStudyPath, STUDY_PATHS } from "../content/paths";
import { getPageMeta, loadAllLessonScripts } from "../lib/data";
import { useProgress } from "../lib/hooks/useProgress";
import type { LessonScript } from "../lib/types";

export function LessonsPage() {
  const [lessons, setLessons] = useState<LessonScript[]>([]);
  const [topicFilter, setTopicFilter] = useState<string>("");
  const [pathFilter, setPathFilter] = useState<string>("");
  const { progress } = useProgress();

  useEffect(() => {
    loadAllLessonScripts().then(setLessons);
  }, []);

  const lessonCards = useMemo(() => {
    const allowedPaths = pathFilter
      ? new Set(getStudyPath(pathFilter as Parameters<typeof getStudyPath>[0]).pagePaths)
      : null;

    return lessons
      .filter((lesson) => (topicFilter ? lesson.topic === topicFilter : true))
      .filter((lesson) => (allowedPaths ? allowedPaths.has(lesson.pagePath) : true))
      .sort((a, b) => {
        if (allowedPaths) {
          const pathOrder = getStudyPath(pathFilter as Parameters<typeof getStudyPath>[0]).pagePaths;
          return pathOrder.indexOf(a.pagePath) - pathOrder.indexOf(b.pagePath);
        }
        return a.title.localeCompare(b.title);
      })
      .map((lesson) => {
        const page = getPageMeta(lesson.pageId);
        const lessonProgress = progress.lessonProgress[lesson.id];
        return {
          lesson,
          page,
          completed: lessonProgress?.completed ?? false,
          playCount: lessonProgress?.playCount ?? 0,
          lastPosition: lessonProgress?.lastPosition ?? 0,
        };
      });
  }, [lessons, pathFilter, progress.lessonProgress, topicFilter]);

  const topics = useMemo(
    () => [...new Set(lessons.map((lesson) => lesson.topic))].sort(),
    [lessons],
  );

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Lessons
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Lesson browser
        </h1>
      </header>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Topic</span>
            <select
              value={topicFilter}
              onChange={(event) => setTopicFilter(event.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="">All Topics</option>
              {topics.map((topic) => (
                <option key={topic} value={topic}>
                  {topic}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Path</span>
            <select
              value={pathFilter}
              onChange={(event) => setPathFilter(event.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="">All Paths</option>
              {STUDY_PATHS.map((path) => (
                <option key={path.id} value={path.id}>
                  {path.title}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-400">
          Loaded {lessons.length} checked-in lesson script{lessons.length === 1 ? "" : "s"}.
        </p>
      </div>
      <div className="grid gap-3">
        {lessonCards.map(({ lesson, page, completed, playCount, lastPosition }) => (
          <Link
            key={lesson.id}
            to={`/lessons/${lesson.id}`}
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-700 hover:bg-slate-900"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">{lesson.title}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  {page?.title ?? lesson.topic} · {lesson.estimatedDuration}
                </p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-400">
                  <span className="rounded-full border border-slate-700 px-2 py-1">
                    {completed ? "Completed" : "In progress"}
                  </span>
                  <span className="rounded-full border border-slate-700 px-2 py-1">
                    Plays {playCount}
                  </span>
                  <span className="rounded-full border border-slate-700 px-2 py-1">
                    Saved {Math.round(lastPosition)}s
                  </span>
                </div>
              </div>
              <span className="text-xl text-sky-400" aria-hidden="true">→</span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
