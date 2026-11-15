import { describe, expect, it } from "vitest";
import {
  createHandbookTutorContext,
  createPracticeTutorContext,
  createQuestionTutorContext,
  createScenarioTutorContext,
} from "../tutor-context";
import type { HandbookDocument, PracticeFollowUpItem, PracticeQuestionItem } from "../types";

const handbookDocument: HandbookDocument = {
  id: "linux-syscalls",
  topic: "linux",
  pageId: "linux/syscalls",
  pagePath: "linux/syscalls.md",
  title: "Syscalls",
  type: "handbook",
  tier: "core",
  disciplines: ["site-reliability-engineering"],
  timeToRead: "18 min",
  prereqs: [],
  keyQuestions: ["What happens on kernel entry?"],
  rawMarkdown: "# Syscalls\n\n## Mental Model\nA syscall crosses privilege boundaries.",
  sections: [{ id: "mental-model", title: "Mental Model", level: 2 }],
};

const questionItem: PracticeQuestionItem = {
  id: "linux-question-01",
  kind: "question",
  topic: "linux",
  pageId: "linux/syscalls",
  pagePath: "linux/syscalls.md",
  pageTitle: "Syscalls",
  tier: "advanced",
  disciplines: ["site-reliability-engineering"],
  tags: ["kernel"],
  difficulty: 2,
  prompt: "Why does syscall overhead matter?",
  answer: "Because the kernel boundary adds latency and policy checks.",
  answerChecklist: ["mention privilege transition", "mention hot paths"],
  sourceSections: ["Mental Model"],
  relatedPages: ["linux/processes-and-threads.md"],
  practiceMode: "recall",
};

const followUpItem: PracticeFollowUpItem = {
  id: "linux-followup-01",
  kind: "followup",
  topic: "linux",
  pageId: "linux/syscalls",
  pagePath: "linux/syscalls.md",
  pageTitle: "Syscalls",
  tier: "advanced",
  disciplines: ["site-reliability-engineering"],
  tags: ["kernel"],
  difficulty: 3,
  scenarioId: "linux-scenario-01",
  scenarioTitle: "Kernel Entry Regression",
  scenarioContext: "Latency rose after a kernel upgrade.",
  scenarioMode: "analysis",
  followUpIndex: 1,
  followUpTotal: 2,
  prompt: "What signals confirm the regression is syscall-related?",
  answer: "Compare syscall cost and profile the entry path.",
  answerChecklist: ["compare before and after"],
  expectedSignals: ["higher syscall latency", "perf stack in entry code"],
  hint: "Think perf and tracepoints.",
  relatedPages: ["linux/monitoring.md"],
};

describe("tutor context assembly", () => {
  it("creates handbook tutor context from a handbook document", () => {
    expect(createHandbookTutorContext(handbookDocument)).toEqual({
      kind: "handbook-page",
      pageId: "linux/syscalls",
      pagePath: "linux/syscalls.md",
      pageTitle: "Syscalls",
      topic: "linux",
      rawMarkdown: handbookDocument.rawMarkdown,
      tier: "core",
      disciplines: ["site-reliability-engineering"],
      keyQuestions: ["What happens on kernel entry?"],
    });
  });

  it("creates question tutor context from the checked-in question surface", () => {
    expect(createQuestionTutorContext(handbookDocument, questionItem)).toMatchObject({
      kind: "question-answer",
      questionId: questionItem.id,
      question: questionItem.prompt,
      canonicalAnswer: questionItem.answer,
      answerChecklist: questionItem.answerChecklist,
      relatedPages: questionItem.relatedPages,
      pageId: handbookDocument.pageId,
    });
  });

  it("creates scenario tutor context from the checked-in scenario surface", () => {
    expect(createScenarioTutorContext(handbookDocument, followUpItem)).toMatchObject({
      kind: "scenario-answer",
      scenarioId: followUpItem.scenarioId,
      scenarioTitle: followUpItem.scenarioTitle,
      scenarioContext: followUpItem.scenarioContext,
      followUpId: followUpItem.id,
      followUpQuestion: followUpItem.prompt,
      canonicalAnswer: followUpItem.answer,
      expectedSignals: followUpItem.expectedSignals,
    });
  });

  it("routes mixed practice items to the correct tutor context shape", () => {
    expect(createPracticeTutorContext(handbookDocument, questionItem).kind).toBe("question-answer");
    expect(createPracticeTutorContext(handbookDocument, followUpItem).kind).toBe("scenario-answer");
  });
});
