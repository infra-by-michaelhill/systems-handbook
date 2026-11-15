import { Link, useParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { AudioPlayer } from "../components/AudioPlayer";
import { getPageMeta, loadLessonById } from "../lib/data";
import { handbookPathFromPageMeta } from "../lib/handbook";
import { useProgress } from "../lib/hooks/useProgress";
import type { LessonScript } from "../lib/types";

export function LessonPage() {
  const { lessonId } = useParams();
  const [lesson, setLesson] = useState<LessonScript | null>(null);
  const { getLessonProgress, updateLessonProgress } = useProgress();

  useEffect(() => {
    if (!lessonId) {
      setLesson(null);
      return;
    }
    loadLessonById(lessonId).then(setLesson);
  }, [lessonId]);

  const page = lesson ? getPageMeta(lesson.pageId) : undefined;
  const lessonProgress = lesson ? getLessonProgress(lesson.id) : undefined;
  const audioSrc =
    page?.hasAudio && lesson ? `/audio/${lesson.id}.mp3` : undefined;

  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          Lesson
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          {lesson?.title ?? lessonId ?? "placeholder"}
        </h1>
      </header>
      {lesson ? (
        <>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm text-slate-400">
                  {page?.title ?? lesson.topic} · {lesson.estimatedDuration}
                </p>
                <p className="mt-2 text-sm leading-6 text-slate-300">{lesson.script}</p>
                {page ? (
                  <div className="mt-3">
                    <Link
                      to={handbookPathFromPageMeta(page)}
                      className="inline-flex rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
                    >
                      Open handbook page
                    </Link>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() =>
                  updateLessonProgress(lesson.id, {
                    completed: !(lessonProgress?.completed ?? false),
                  })
                }
                className="rounded-full border border-slate-700 px-3 py-2 text-sm text-slate-200 transition hover:border-sky-500 hover:text-sky-300"
              >
                {(lessonProgress?.completed ?? false) ? "Completed" : "Mark done"}
              </button>
            </div>
          </div>

          <AudioPlayer
            src={audioSrc}
            title={lesson.title}
            initialPosition={lessonProgress?.lastPosition ?? 0}
            onPositionChange={(seconds) =>
              updateLessonProgress(lesson.id, { lastPosition: seconds })
            }
            onPlay={() =>
              updateLessonProgress(lesson.id, { incrementPlayCount: true })
            }
          />

          <div className="grid gap-3">
            {lesson.sections.map((section) => (
              <div
                key={section.title}
                className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-semibold text-white">{section.title}</h2>
                  <span className="text-xs text-slate-500">
                    {Math.round(section.startPercent)}%
                  </span>
                </div>
                <p className="mt-2 text-sm leading-6 text-slate-400">{section.text}</p>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-sm leading-6 text-slate-400">
          Lesson not found.
        </div>
      )}
    </section>
  );
}
