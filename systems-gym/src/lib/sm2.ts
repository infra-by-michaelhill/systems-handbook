import type {
  ItemProgress,
  ItemType,
  MasteryLevel,
  ReviewScore,
} from "./types";

export function todayIsoDate(date = new Date()): string {
  return date.toISOString().split("T")[0];
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function createNewItem(
  id: string,
  type: ItemType,
  topicSlug: string,
  pageId: string,
  now = new Date(),
): ItemProgress {
  return {
    id,
    type,
    topicSlug,
    pageId,
    easeFactor: 2.5,
    interval: 0,
    repetitions: 0,
    nextReview: todayIsoDate(now),
    history: [],
  };
}

export function processReview(
  item: ItemProgress,
  score: ReviewScore,
  draftAnswer?: string,
  now = new Date(),
): ItemProgress {
  let { easeFactor, interval, repetitions } = item;

  if (score < 3) {
    repetitions = 0;
    interval = 1;
  } else {
    repetitions += 1;
    if (repetitions === 1) {
      interval = 1;
    } else if (repetitions === 2) {
      interval = 3;
    } else {
      interval = Math.round(interval * easeFactor);
    }
  }

  easeFactor = easeFactor + (0.1 - (5 - score) * (0.08 + (5 - score) * 0.02));
  easeFactor = Math.max(1.3, Math.min(3, easeFactor));

  return {
    ...item,
    easeFactor,
    interval,
    repetitions,
    nextReview: todayIsoDate(addDays(now, interval)),
    lastReview: now.toISOString(),
    history: [
      ...item.history,
      {
        date: now.toISOString(),
        score,
        ...(draftAnswer ? { draftAnswer } : {}),
      },
    ],
  };
}

export function isDue(item: ItemProgress, now = new Date()): boolean {
  return item.nextReview <= todayIsoDate(now);
}

export function getMasteryLevel(item: ItemProgress): MasteryLevel {
  if (item.history.length === 0) {
    return "new";
  }

  const average =
    item.history.reduce((sum, review) => sum + review.score, 0) /
    item.history.length;

  if (average >= 4.5 && item.interval > 21) {
    return "mastered";
  }
  if (average >= 3.5 && item.interval >= 3) {
    return "familiar";
  }
  return "learning";
}
