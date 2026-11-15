import type {
  HandbookDocument,
  PracticeFollowUpItem,
  PracticeQuestionItem,
  TutorContext,
  TutorHandbookPageContext,
  TutorQuestionAnswerContext,
  TutorScenarioAnswerContext,
} from "./types";

export function createHandbookTutorContext(
  document: HandbookDocument,
): TutorHandbookPageContext {
  return {
    kind: "handbook-page",
    pageId: document.pageId,
    pagePath: document.pagePath,
    pageTitle: document.title,
    topic: document.topic,
    rawMarkdown: document.rawMarkdown,
    tier: document.tier,
    disciplines: document.disciplines,
    keyQuestions: document.keyQuestions,
  };
}

export function createQuestionTutorContext(
  document: HandbookDocument,
  item: PracticeQuestionItem,
): TutorQuestionAnswerContext {
  return {
    kind: "question-answer",
    pageId: document.pageId,
    pagePath: document.pagePath,
    pageTitle: document.title,
    topic: document.topic,
    rawMarkdown: document.rawMarkdown,
    questionId: item.id,
    question: item.prompt,
    canonicalAnswer: item.answer,
    answerChecklist: item.answerChecklist,
    relatedPages: item.relatedPages,
  };
}

export function createScenarioTutorContext(
  document: HandbookDocument,
  item: PracticeFollowUpItem,
): TutorScenarioAnswerContext {
  return {
    kind: "scenario-answer",
    pageId: document.pageId,
    pagePath: document.pagePath,
    pageTitle: document.title,
    topic: document.topic,
    rawMarkdown: document.rawMarkdown,
    scenarioId: item.scenarioId,
    scenarioTitle: item.scenarioTitle,
    scenarioContext: item.scenarioContext,
    followUpId: item.id,
    followUpQuestion: item.prompt,
    canonicalAnswer: item.answer,
    answerChecklist: item.answerChecklist,
    expectedSignals: item.expectedSignals,
    relatedPages: item.relatedPages,
  };
}

export function createPracticeTutorContext(
  document: HandbookDocument,
  item: PracticeQuestionItem | PracticeFollowUpItem,
): TutorContext {
  if (item.kind === "question") {
    return createQuestionTutorContext(document, item);
  }

  return createScenarioTutorContext(document, item);
}
