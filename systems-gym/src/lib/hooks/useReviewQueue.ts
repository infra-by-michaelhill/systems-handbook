import { useEffect, useMemo, useState } from "react";
import { filterItems, orderReviewQueue } from "../filters";
import type {
  PracticeFilters,
  PracticeItem,
  ProgressStore,
  ReviewQueueStats,
} from "../types";

export function useReviewQueue(
  items: PracticeItem[],
  filters: PracticeFilters,
  progress: ProgressStore,
) {
  const queue = useMemo(() => {
    const filtered = filterItems(items, filters, progress);
    return orderReviewQueue(filtered, progress);
  }, [filters, items, progress]);

  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [queue.length, filters.mode, filters.pageId, filters.path, filters.smartMode, filters.topic]);

  useEffect(() => {
    if (index >= queue.length && queue.length > 0) {
      setIndex(queue.length - 1);
    }
  }, [index, queue.length]);

  const currentItem = queue[index] ?? null;

  const stats: ReviewQueueStats = {
    total: queue.length,
    due: queue.filter((item) => {
      const state = progress.items[item.id];
      return state ? state.nextReview <= new Date().toISOString().split("T")[0] : true;
    }).length,
    newItems: queue.filter((item) => !progress.items[item.id]).length,
  };

  return {
    queue,
    currentItem,
    remaining: Math.max(queue.length - index, 0),
    index,
    stats,
    next() {
      setIndex((current) => Math.min(current + 1, Math.max(queue.length - 1, 0)));
    },
    skip() {
      setIndex((current) => Math.min(current + 1, Math.max(queue.length - 1, 0)));
    },
    reset() {
      setIndex(0);
    },
  };
}
