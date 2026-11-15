import { DEFAULT_PATH_ID } from "../content/paths";
import type { ProgressStore } from "./types";

const STORAGE_KEY = "sysgym-progress";
const STORAGE_VERSION = 1;
const SAVE_DEBOUNCE_MS = 500;

const emptyProgress = (): ProgressStore => ({
  version: STORAGE_VERSION,
  items: {},
  lessonProgress: {},
  preferences: {
    currentPath: DEFAULT_PATH_ID,
  },
});

let saveTimeout: ReturnType<typeof setTimeout> | undefined;

function hasStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function normalizeProgress(raw: Partial<ProgressStore> | null | undefined): ProgressStore {
  const base = emptyProgress();
  if (!raw) {
    return base;
  }

  return {
    version: STORAGE_VERSION,
    items: raw.items ?? base.items,
    lessonProgress: raw.lessonProgress ?? base.lessonProgress,
    preferences: {
      currentPath: raw.preferences?.currentPath ?? base.preferences.currentPath,
    },
  };
}

export function getProgress(): ProgressStore {
  if (!hasStorage()) {
    return emptyProgress();
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return emptyProgress();
    }
    return normalizeProgress(JSON.parse(raw) as Partial<ProgressStore>);
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(progress: ProgressStore): void {
  if (!hasStorage()) {
    return;
  }

  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }

  saveTimeout = window.setTimeout(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    } catch (error) {
      console.warn("Unable to save SysGym progress", error);
    }
  }, SAVE_DEBOUNCE_MS);
}

export function exportProgress(): string {
  return JSON.stringify(getProgress(), null, 2);
}

export function importProgress(json: string): ProgressStore {
  const parsed = normalizeProgress(JSON.parse(json) as Partial<ProgressStore>);
  saveProgress(parsed);
  return parsed;
}

export function resetProgress(): ProgressStore {
  const next = emptyProgress();
  saveProgress(next);
  return next;
}
