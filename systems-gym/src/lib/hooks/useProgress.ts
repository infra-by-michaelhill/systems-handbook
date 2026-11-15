import { useCallback, useEffect, useMemo, useState } from "react";
import { createNewItem, getMasteryLevel, isDue, processReview } from "../sm2";
import {
  exportProgress,
  getProgress,
  importProgress,
  resetProgress,
  saveProgress,
} from "../storage";
import type {
  ItemType,
  PathId,
  ProgressStats,
  ProgressStore,
  ReviewScore,
} from "../types";

function computeStreak(progress: ProgressStore): number {
  const reviewDates = Object.values(progress.items)
    .flatMap((item) => item.history.map((entry) => entry.date.split("T")[0]))
    .sort()
    .filter((value, index, array) => index === 0 || array[index - 1] !== value);

  if (reviewDates.length === 0) {
    return 0;
  }

  let streak = 0;
  let cursor = new Date();

  while (true) {
    const iso = cursor.toISOString().split("T")[0];
    if (reviewDates.includes(iso)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
      continue;
    }
    break;
  }

  return streak;
}

function computeStats(progress: ProgressStore): ProgressStats {
  const entries = Object.values(progress.items).flatMap((item) => item.history);
  const totalReviewed = entries.length;
  const averageScore = totalReviewed
    ? entries.reduce((sum, entry) => sum + entry.score, 0) / totalReviewed
    : 0;
  const dueToday = Object.values(progress.items).filter((item) => isDue(item)).length;

  const topicScores = Object.values(progress.items).reduce<Record<string, number[]>>(
    (acc, item) => {
      acc[item.topicSlug] ??= [];
      acc[item.topicSlug].push(
        item.history.reduce((sum, entry) => sum + entry.score, 0) /
          item.history.length || 0,
      );
      return acc;
    },
    {},
  );

  return {
    totalReviewed,
    dueToday,
    averageScore,
    streak: computeStreak(progress),
    topicScores: Object.fromEntries(
      Object.entries(topicScores).map(([topic, scores]) => [
        topic,
        scores.reduce((sum, score) => sum + score, 0) / scores.length,
      ]),
    ),
  };
}

export function useProgress() {
  const [progress, setProgress] = useState<ProgressStore>(() => getProgress());

  useEffect(() => {
    saveProgress(progress);
  }, [progress]);

  const recordReview = useCallback(
    (
      itemId: string,
      score: ReviewScore,
      meta: { type: ItemType; topicSlug: string; pageId: string; draftAnswer?: string },
    ) => {
      setProgress((current) => {
        const existing =
          current.items[itemId] ??
          createNewItem(itemId, meta.type, meta.topicSlug, meta.pageId);
        return {
          ...current,
          items: {
            ...current.items,
            [itemId]: processReview(existing, score, meta.draftAnswer),
          },
        };
      });
    },
    [],
  );

  const getItemProgress = useCallback(
    (itemId: string) => progress.items[itemId],
    [progress.items],
  );

  const resetItem = useCallback((itemId: string) => {
    setProgress((current) => {
      const nextItems = { ...current.items };
      delete nextItems[itemId];
      return {
        ...current,
        items: nextItems,
      };
    });
  }, []);

  const setCurrentPath = useCallback((pathId: PathId) => {
    setProgress((current) => ({
      ...current,
      preferences: {
        ...current.preferences,
        currentPath: pathId,
      },
    }));
  }, []);

  const updateLessonProgress = useCallback(
    (
      lessonId: string,
      updates: Partial<{
        completed: boolean;
        lastPosition: number;
        incrementPlayCount: boolean;
      }>,
    ) => {
      setProgress((current) => {
        const existing = current.lessonProgress[lessonId] ?? {
          lessonId,
          completed: false,
          lastPosition: 0,
          playCount: 0,
        };

        return {
          ...current,
          lessonProgress: {
            ...current.lessonProgress,
            [lessonId]: {
              ...existing,
              completed: updates.completed ?? existing.completed,
              lastPosition: updates.lastPosition ?? existing.lastPosition,
              playCount: updates.incrementPlayCount
                ? existing.playCount + 1
                : existing.playCount,
              lastPlayed: updates.incrementPlayCount
                ? new Date().toISOString()
                : existing.lastPlayed,
            },
          },
        };
      });
    },
    [],
  );

  const getLessonProgress = useCallback(
    (lessonId: string) => progress.lessonProgress[lessonId],
    [progress.lessonProgress],
  );

  const stats = useMemo(() => computeStats(progress), [progress]);

  return {
    progress,
    recordReview,
    resetItem,
    getItemProgress,
    getLessonProgress,
    setCurrentPath,
    updateLessonProgress,
    exportProgressJson: exportProgress,
    importProgressJson(json: string) {
      const next = importProgress(json);
      setProgress(next);
    },
    resetAllProgress() {
      const next = resetProgress();
      setProgress(next);
    },
    getMasteryLevel,
    stats,
  };
}
