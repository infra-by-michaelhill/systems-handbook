import { getStudyPath } from "../content/paths";
import { getMasteryLevel, isDue } from "./sm2";
import type {
  PracticeFilters,
  PracticeItem,
  ProgressStore,
  SmartMode,
} from "./types";

export function getPathMembership(pagePath: string) {
  return {
    inCorePath: getStudyPath("core-systems-path").pagePaths.includes(pagePath),
    inSrePath: getStudyPath("site-reliability-engineering").pagePaths.includes(pagePath),
    inAiInfraPath: getStudyPath("ai-infrastructure-engineering").pagePaths.includes(pagePath),
    inHpcPath: getStudyPath("hpc-systems-engineering").pagePaths.includes(pagePath),
  };
}

function byCurrentPath(progress: ProgressStore, items: PracticeItem[]): PracticeItem[] {
  const current = getStudyPath(progress.preferences.currentPath);
  const allowed = new Set(current.pagePaths);
  return items.filter((item) => allowed.has(item.pagePath));
}

export function applySmartMode(
  mode: SmartMode | undefined,
  items: PracticeItem[],
  progress: ProgressStore,
): PracticeItem[] {
  switch (mode) {
    case "review-due":
      return items.filter((item) => {
        const progressItem = progress.items[item.id];
        return progressItem ? isDue(progressItem) : true;
      });
    case "fresh-start":
      return items.filter((item) => !progress.items[item.id]);
    case "core-path": {
      const allowed = new Set(getStudyPath("core-systems-path").pagePaths);
      return items.filter((item) => allowed.has(item.pagePath));
    }
    case "current-specialization":
      return byCurrentPath(progress, items);
    case "deep-dive":
    case "quick-drill":
    default:
      return items;
  }
}

export function filterItems(
  items: PracticeItem[],
  filters: PracticeFilters,
  progress: ProgressStore,
): PracticeItem[] {
  let next = items;

  if (!filters.includeDrafts) {
    next = next.filter((item) => !item.draft);
  }

  if (filters.topic) {
    next = next.filter((item) => item.topic === filters.topic);
  }

  if (filters.pageId) {
    next = next.filter((item) => item.pageId === filters.pageId);
  }

  if (filters.path) {
    const allowed = new Set(getStudyPath(filters.path).pagePaths);
    next = next.filter((item) => allowed.has(item.pagePath));
  }

  next = next.filter((item) =>
    filters.mode === "questions" ? item.kind === "question" : item.kind === "followup",
  );

  next = applySmartMode(filters.smartMode, next, progress);
  return next;
}

export function orderReviewQueue(
  items: PracticeItem[],
  progress: ProgressStore,
): PracticeItem[] {
  const due = items
    .filter((item) => {
      const state = progress.items[item.id];
      return state ? isDue(state) : false;
    })
    .sort((a, b) => {
      const aProgress = progress.items[a.id];
      const bProgress = progress.items[b.id];
      return (aProgress?.nextReview ?? "").localeCompare(bProgress?.nextReview ?? "");
    });

  const fresh = items.filter((item) => !progress.items[item.id]);
  const learning = items
    .filter((item) => {
      const state = progress.items[item.id];
      return state && !isDue(state);
    })
    .sort((a, b) => {
      const aState = progress.items[a.id];
      const bState = progress.items[b.id];
      return getMasteryLevel(aState).localeCompare(getMasteryLevel(bState));
    });

  return [...due, ...fresh, ...learning];
}
