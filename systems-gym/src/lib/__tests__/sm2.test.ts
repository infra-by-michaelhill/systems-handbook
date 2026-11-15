import { describe, expect, it } from "vitest";
import { createNewItem, getMasteryLevel, isDue, processReview } from "../sm2";

describe("sm2", () => {
  it("creates a new due item", () => {
    const item = createNewItem("q1", "question", "hardware", "hardware/foundations");
    expect(item.easeFactor).toBe(2.5);
    expect(item.interval).toBe(0);
    expect(isDue(item)).toBe(true);
  });

  it("resets repetitions on low score", () => {
    const item = createNewItem("q1", "question", "hardware", "hardware/foundations");
    const reviewed = processReview(item, 2);
    expect(reviewed.repetitions).toBe(0);
    expect(reviewed.interval).toBe(1);
  });

  it("advances interval on successful reviews", () => {
    const item = createNewItem("q1", "question", "hardware", "hardware/foundations");
    const first = processReview(item, 4, undefined, new Date("2026-03-14T00:00:00.000Z"));
    const second = processReview(first, 5, undefined, new Date("2026-03-15T00:00:00.000Z"));
    expect(first.interval).toBe(1);
    expect(second.interval).toBe(3);
    expect(second.repetitions).toBe(2);
  });

  it("bounds ease factor", () => {
    let item = createNewItem("q1", "question", "hardware", "hardware/foundations");
    for (let index = 0; index < 10; index += 1) {
      item = processReview(item, 1);
    }
    expect(item.easeFactor).toBeGreaterThanOrEqual(1.3);
  });

  it("computes mastery", () => {
    let item = createNewItem("q1", "question", "hardware", "hardware/foundations");
    item = processReview(item, 5);
    item = processReview(item, 5);
    item = processReview(item, 5);
    expect(getMasteryLevel(item)).toBe("familiar");
  });
});
