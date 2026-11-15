import { describe, expect, it } from "vitest";
import { DEFAULT_PATH_ID } from "../../content/paths";
import { filterItems, getPathMembership } from "../filters";
import type { PracticeFilters, PracticeItem, ProgressStore } from "../types";

const items: PracticeItem[] = [
  {
    id: "hardware-q1",
    kind: "question",
    topic: "hardware",
    pageId: "hardware/foundations",
    pagePath: "hardware/foundations.md",
    pageTitle: "Hardware Foundations",
    tier: "core",
    disciplines: ["hpc-systems-engineering"],
    tags: ["systems-basics"],
    difficulty: 1,
    prompt: "Q1",
    answer: "A1",
    sourceSections: ["Mental Model"],
    relatedPages: ["hardware/foundations.md"],
    practiceMode: "recall",
  },
  {
    id: "sre-f1",
    kind: "followup",
    topic: "sre",
    pageId: "sre/foundations",
    pagePath: "sre/foundations.md",
    pageTitle: "SRE Foundations",
    tier: "core",
    disciplines: ["site-reliability-engineering"],
    tags: ["reliability"],
    difficulty: 2,
    scenarioId: "sre-scenario-01",
    scenarioTitle: "Scenario",
    scenarioContext: "A rollout is causing errors.",
    scenarioMode: "analysis",
    followUpIndex: 1,
    followUpTotal: 1,
    prompt: "F1",
    answer: "A2",
    relatedPages: ["sre/foundations.md"],
  },
];

const progress: ProgressStore = {
  version: 1,
  items: {},
  lessonProgress: {},
  preferences: {
    currentPath: DEFAULT_PATH_ID,
  },
};

describe("filters", () => {
  it("filters by practice mode", () => {
    const filters: PracticeFilters = { mode: "questions" };
    expect(filterItems(items, filters, progress)).toHaveLength(1);
  });

  it("filters by path", () => {
    const filters: PracticeFilters = {
      mode: "questions",
      path: "core-systems-path",
    };
    expect(filterItems(items, filters, progress)).toHaveLength(1);
  });

  it("returns path membership helpers", () => {
    expect(getPathMembership("hardware/foundations.md").inCorePath).toBe(true);
    expect(getPathMembership("sre/foundations.md").inSrePath).toBe(true);
  });

  it("filters by page id", () => {
    const filters: PracticeFilters = {
      mode: "questions",
      pageId: "hardware/foundations",
    };
    expect(filterItems(items, filters, progress)).toHaveLength(1);
  });
});
