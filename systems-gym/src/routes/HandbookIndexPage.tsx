import { Link } from "react-router-dom";
import { useMemo, useState } from "react";
import { STUDY_PATHS, getStudyPath } from "../content/paths";
import { getContentManifest } from "../lib/data";
import { handbookPathFromPageMeta, lessonPathFromPageId } from "../lib/handbook";
import type { PageType } from "../lib/types";

export function HandbookIndexPage() {
  const manifest = getContentManifest();
  const [topicFilter, setTopicFilter] = useState("");
  const [pathFilter, setPathFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<PageType | "">("");
  const [query, setQuery] = useState("");

  const pages = useMemo(() => {
    const allowedPaths = pathFilter
      ? new Set(getStudyPath(pathFilter as Parameters<typeof getStudyPath>[0]).pagePaths)
      : null;
    const normalizedQuery = query.trim().toLowerCase();

    return manifest.topics
      .flatMap((topic) => topic.pages.map((page) => ({ topic, page })))
      .filter(({ topic }) => (topicFilter ? topic.slug === topicFilter : true))
      .filter(({ page }) => (page.hasHandbookDocument ? true : false))
      .filter(({ page }) => (typeFilter ? page.type === typeFilter : true))
      .filter(({ page }) => (allowedPaths ? allowedPaths.has(page.path) : true))
      .filter(({ topic, page }) => {
        if (!normalizedQuery) {
          return true;
        }
        return [topic.name, topic.slug, page.title, page.path, ...page.keyQuestions]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((a, b) => a.page.path.localeCompare(b.page.path));
  }, [manifest.topics, pathFilter, query, topicFilter, typeFilter]);

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Handbook
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Read the source material in-app
        </h1>
        <p className="text-sm leading-6 text-slate-400">
          Browse handbook pages directly, then jump into lessons or page-specific practice.
        </p>
      </header>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Search</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="title, path, key question"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-sky-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Topic</span>
            <select
              value={topicFilter}
              onChange={(event) => setTopicFilter(event.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="">All Topics</option>
              {manifest.topics.map((topic) => (
                <option key={topic.slug} value={topic.slug}>
                  {topic.name}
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
          <label className="space-y-1">
            <span className="text-xs uppercase tracking-[0.18em] text-slate-500">Type</span>
            <select
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value as PageType | "")}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="">All Types</option>
              <option value="handbook">Handbook</option>
              <option value="reference">Reference</option>
              <option value="playbook">Playbook</option>
              <option value="lab">Lab</option>
            </select>
          </label>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-400">
          Showing {pages.length} page{pages.length === 1 ? "" : "s"} from {manifest.totalPages} total.
        </p>
      </div>

      <div className="grid gap-3">
        {pages.map(({ topic, page }) => (
          <article
            key={page.id}
            className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-700 hover:bg-slate-900"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.18em] text-sky-400">
                    {topic.name}
                  </p>
                  <h2 className="mt-1 text-lg font-semibold text-white">{page.title}</h2>
                  <p className="mt-1 text-sm text-slate-400">
                    {page.path} · {page.timeToRead}
                  </p>
                </div>
                <span className="rounded-full border border-slate-700 px-2 py-1 text-xs text-slate-300">
                  {page.tier}
                </span>
              </div>

              <div className="flex flex-wrap gap-2 text-xs text-slate-400">
                <span className="rounded-full border border-slate-700 px-2 py-1">{page.type}</span>
                {page.hasLesson ? (
                  <span className="rounded-full border border-emerald-800 px-2 py-1 text-emerald-300">
                    lesson
                  </span>
                ) : null}
                {page.hasQuestions ? (
                  <span className="rounded-full border border-sky-800 px-2 py-1 text-sky-300">
                    questions
                  </span>
                ) : null}
                {page.hasScenarios ? (
                  <span className="rounded-full border border-violet-800 px-2 py-1 text-violet-300">
                    scenarios
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                <Link
                  to={handbookPathFromPageMeta(page)}
                  className="rounded-full bg-sky-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
                >
                  Read page
                </Link>
                {page.hasLesson ? (
                  <Link
                    to={lessonPathFromPageId(page.id)}
                    className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                  >
                    Lesson
                  </Link>
                ) : null}
                {page.hasQuestions || page.hasScenarios ? (
                  <Link
                    to={`/practice?topic=${topic.slug}&page=${encodeURIComponent(page.id)}&mode=${page.hasQuestions ? "questions" : "scenarios"}`}
                    className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                  >
                    Practice
                  </Link>
                ) : null}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
