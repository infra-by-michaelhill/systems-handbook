import { Link, Navigate, useParams } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { HandbookTutor } from "../components/HandbookTutor";
import { HandbookOutline } from "../components/HandbookOutline";
import { MarkdownViewer } from "../components/MarkdownViewer";
import { isTutorEnabled } from "../lib/config";
import { getPageMeta, getTopic, loadHandbookDocument } from "../lib/data";
import { handbookPathFromPageId, lessonPathFromPageId } from "../lib/handbook";
import { createHandbookTutorContext } from "../lib/tutor-context";
import type { HandbookDocument, TutorHandbookPageContext } from "../lib/types";

export function HandbookPage() {
  const { topicSlug, pageSlug } = useParams();
  const [document, setDocument] = useState<HandbookDocument | null | undefined>(undefined);
  const tutorEnabled = isTutorEnabled();
  const pageId = topicSlug && pageSlug ? `${topicSlug}/${pageSlug}` : undefined;

  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!pageId) {
        setDocument(undefined);
        return;
      }
      const next = await loadHandbookDocument(pageId);
      if (!cancelled) {
        setDocument(next);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [pageId]);

  const page = useMemo(() => (pageId ? getPageMeta(pageId) : undefined), [pageId]);
  const topic = useMemo(() => (topicSlug ? getTopic(topicSlug) : undefined), [topicSlug]);
  const tutorContext = useMemo<TutorHandbookPageContext | null>(() => {
    if (!document) {
      return null;
    }

    return createHandbookTutorContext(document);
  }, [document]);

  if (!topicSlug || !pageSlug) {
    return <Navigate replace to="/handbook" />;
  }

  return (
    <section className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Handbook
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-white">
          {document?.title ?? page?.title ?? pageSlug}
        </h1>
        {page ? (
          <div className="flex flex-wrap gap-2 text-xs text-slate-400">
            <span className="rounded-full border border-slate-700 px-2 py-1">
              {page.type}
            </span>
            <span className="rounded-full border border-slate-700 px-2 py-1">
              {page.tier}
            </span>
            <span className="rounded-full border border-slate-700 px-2 py-1">
              {page.timeToRead}
            </span>
            {page.disciplines.map((discipline) => (
              <span key={discipline} className="rounded-full border border-slate-800 px-2 py-1">
                {discipline}
              </span>
            ))}
          </div>
        ) : null}
      </header>

      {page ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex flex-wrap gap-2">
            {page.hasLesson ? (
              <Link
                to={lessonPathFromPageId(page.id)}
                className="rounded-full bg-sky-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                Start lesson
              </Link>
            ) : null}
            {page.hasQuestions || page.hasScenarios ? (
              <Link
                to={`/practice?topic=${topicSlug}&page=${encodeURIComponent(page.id)}&mode=${page.hasQuestions ? "questions" : "scenarios"}`}
                className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
              >
                Practice this page
              </Link>
            ) : null}
            <Link
              to="/handbook"
              className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
            >
              Back to handbook
            </Link>
          </div>
        </div>
      ) : null}

      {document ? (
        <div
          className={[
            "grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]",
            tutorEnabled ? "xl:grid-cols-[minmax(0,1fr)_17rem_22rem]" : "",
          ].join(" ")}
        >
          <div className="space-y-4">
            <HandbookOutline sections={document.sections} mobileOnly />
            <MarkdownViewer markdown={document.rawMarkdown} pagePath={document.pagePath} />
            {page ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                <p className="text-xs font-medium uppercase tracking-[0.18em] text-slate-500">
                  Related study surfaces
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {page.hasLesson ? (
                    <Link
                      to={lessonPathFromPageId(page.id)}
                      className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                    >
                      Open lesson
                    </Link>
                  ) : null}
                  {page.hasQuestions || page.hasScenarios ? (
                    <Link
                      to={`/practice?topic=${topicSlug}&page=${encodeURIComponent(page.id)}&mode=${page.hasQuestions ? "questions" : "scenarios"}`}
                      className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                    >
                      Open page practice
                    </Link>
                  ) : null}
                  {page.prereqs.map((prereq) => (
                    <Link
                      key={prereq}
                      to={handbookPathFromPageId(prereq.replace(/\.md$/, ""))}
                      className="rounded-full border border-slate-800 px-3 py-2 text-sm text-slate-300 transition hover:border-sky-500 hover:text-sky-300"
                    >
                      Prereq: {prereq.replace(".md", "")}
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <HandbookOutline sections={document.sections} desktopOnly />
          {tutorEnabled && tutorContext ? (
            <HandbookTutor
              context={tutorContext}
              topicName={topic?.name ?? topicSlug}
            />
          ) : null}
        </div>
      ) : document === undefined ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          Loading handbook page...
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-sm text-slate-400">
          Handbook page not found.
        </div>
      )}
    </section>
  );
}
