import { Link } from "react-router-dom";
import { getStudyPath } from "../content/paths";
import { getContentManifest } from "../lib/data";
import { useProgress } from "../lib/hooks/useProgress";

function recommendation(dueCount: number, streak: number, currentPathTitle: string) {
  if (dueCount > 0) {
    return {
      title: "Review due items first",
      body: `You have ${dueCount} scheduled review item${dueCount === 1 ? "" : "s"} ready now.`,
      to: "/practice?smartMode=review-due&mode=questions",
    };
  }
  if (streak === 0) {
    return {
      title: "Restart momentum",
      body: "Take one quick drill to re-establish a daily review streak.",
      to: "/practice?smartMode=quick-drill&mode=questions",
    };
  }
  return {
    title: "Continue current specialization",
    body: `Stay on ${currentPathTitle} while the queue is clear.`,
    to: "/practice?smartMode=current-specialization&mode=questions",
  };
}

export function HomePage() {
  const manifest = getContentManifest();
  const { progress, stats } = useProgress();
  const currentPath = getStudyPath(progress.preferences.currentPath);
  const nextAction = recommendation(stats.dueToday, stats.streak, currentPath.title);
  const quickActions = [
    {
      title: "Review Due",
      body: "Clear items already scheduled for review.",
      to: "/practice?smartMode=review-due&mode=questions",
    },
    {
      title: "Quick Drill",
      body: "Grab a short mixed session without changing your broader plan.",
      to: "/practice?smartMode=quick-drill&mode=questions",
    },
    {
      title: "Continue Core Path",
      body: "Stay on the shared systems baseline.",
      to: "/practice?smartMode=core-path&path=core-systems-path&mode=questions",
    },
    {
      title: "Continue Current Specialization",
      body: `Resume ${currentPath.title}.`,
      to: `/practice?smartMode=current-specialization&path=${progress.preferences.currentPath}&mode=questions`,
    },
  ];

  return (
    <section className="space-y-6">
      <header className="space-y-3">
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
          SysGym
        </p>
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-white">
            Systems engineering active practice.
          </h1>
          <p className="max-w-xl text-sm leading-6 text-slate-400">
            A static, phone-first companion app for the Systems Handbook with
            local review scheduling, path-aware practice, and optional audio lessons.
          </p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Due Today
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {stats.dueToday}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">
            Streak
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {stats.streak}
          </p>
        </div>
      </div>

      <Link
        to={nextAction.to}
        className="block rounded-3xl border border-sky-500/30 bg-sky-500/10 p-5 transition hover:border-sky-400/60 hover:bg-sky-500/15"
      >
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
          Next Recommended Action
        </p>
        <h2 className="mt-2 text-xl font-semibold text-white">{nextAction.title}</h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">{nextAction.body}</p>
      </Link>

      <div className="grid grid-cols-2 gap-3">
        {quickActions.map((action) => (
          <Link
            key={action.to}
            to={action.to}
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 transition hover:border-slate-700 hover:bg-slate-900"
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {action.title}
                </h2>
                <p className="mt-1 text-sm leading-6 text-slate-400">
                  {action.body}
                </p>
              </div>
              <span className="text-xl text-sky-400" aria-hidden="true">
                →
              </span>
            </div>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Topics</p>
          <p className="mt-2 text-2xl font-semibold text-white">{manifest.topics.length}</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <p className="text-xs uppercase tracking-[0.18em] text-slate-500">Pages</p>
          <p className="mt-2 text-2xl font-semibold text-white">{manifest.totalPages}</p>
        </div>
      </div>
    </section>
  );
}
