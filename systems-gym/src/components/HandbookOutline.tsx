import { markdownHeadingId } from "../lib/handbook";
import type { HandbookSection } from "../lib/types";

interface HandbookOutlineProps {
  sections: HandbookSection[];
  mobileOnly?: boolean;
  desktopOnly?: boolean;
}

export function HandbookOutline({
  sections,
  mobileOnly = false,
  desktopOnly = false,
}: HandbookOutlineProps) {
  if (sections.length === 0) {
    return null;
  }

  return (
    <>
      {!desktopOnly ? (
        <details className={`rounded-2xl border border-slate-800 bg-slate-900/60 p-4 ${mobileOnly ? "" : "lg:hidden"}`}>
          <summary className="cursor-pointer text-sm font-medium uppercase tracking-[0.18em] text-sky-400">
            On this page
          </summary>
          <nav className="mt-3 space-y-2">
            {sections.map((section) => (
              <a
                key={`${section.id}-${section.level}`}
                href={`#${markdownHeadingId(section.title)}`}
                className="block text-sm leading-6 text-slate-300 transition hover:text-sky-300"
                style={{ paddingLeft: `${(section.level - 2) * 12}px` }}
              >
                {section.title}
              </a>
            ))}
          </nav>
        </details>
      ) : null}

      {!mobileOnly ? (
        <aside className={desktopOnly ? "block" : "hidden lg:block"}>
          <div className="sticky top-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400">
              On this page
            </p>
            <nav className="mt-3 space-y-2">
              {sections.map((section) => (
                <a
                  key={`${section.id}-${section.level}`}
                  href={`#${markdownHeadingId(section.title)}`}
                  className="block text-sm leading-6 text-slate-300 transition hover:text-sky-300"
                  style={{ paddingLeft: `${(section.level - 2) * 12}px` }}
                >
                  {section.title}
                </a>
              ))}
            </nav>
          </div>
        </aside>
      ) : null}
    </>
  );
}
