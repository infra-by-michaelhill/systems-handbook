import type {
  TutorContext,
  TutorMessage,
  TutorRequestMessage,
} from "./types";

export function getTutorContextKey(context: TutorContext | null) {
  if (!context) {
    return "no-context";
  }

  switch (context.kind) {
    case "handbook-page":
      return `${context.kind}:${context.pageId}`;
    case "question-answer":
      return `${context.kind}:${context.pageId}:${context.questionId}`;
    case "scenario-answer":
      return `${context.kind}:${context.pageId}:${context.scenarioId}:${context.followUpId}`;
  }
}

export function createTutorMessage(
  role: TutorMessage["role"],
  content: string,
): TutorMessage {
  return {
    id: `${role}-${crypto.randomUUID()}`,
    role,
    content,
    createdAt: new Date().toISOString(),
  };
}

export function toTutorRequestMessages(messages: TutorMessage[]): TutorRequestMessage[] {
  return messages.map(({ role, content }) => ({ role, content }));
}

export function tutorContextSummary(context: TutorContext) {
  switch (context.kind) {
    case "handbook-page":
      return `Context: full page · ${context.pageTitle}`;
    case "question-answer":
      return `Context: source page + question + answer · ${context.pageTitle}`;
    case "scenario-answer":
      return `Context: source page + scenario + answer · ${context.pageTitle}`;
  }
}
