import OpenAI from "openai";
import type { TutorContext, TutorRequest, TutorRequestMessage } from "../src/lib/types";
import {
  TUTOR_GLOBAL_SYSTEM_PROMPT,
  TUTOR_HANDBOOK_MODE_PROMPT,
  TUTOR_QUESTION_MODE_PROMPT,
  TUTOR_SCENARIO_MODE_PROMPT,
} from "../src/lib/tutor-prompts";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const MAX_MESSAGE_COUNT = 12;
const MAX_REQUEST_BODY_CHARS = 100_000;
const MAX_MARKDOWN_CHARS = 30_000;
const rateLimitStore = new Map<string, number[]>();

type ApiRequest = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: {
    remoteAddress?: string;
  };
};

type ApiResponse = {
  status: (code: number) => ApiResponse;
  json: (value: unknown) => void;
  send: (value: string) => void;
  setHeader: (name: string, value: string) => void;
  write?: (value: string) => void;
  end?: (value?: string) => void;
};

function getHeader(request: ApiRequest, key: string) {
  const value = request.headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function getClientKey(request: ApiRequest) {
  return (
    getHeader(request, "x-session-id") ||
    getHeader(request, "x-forwarded-for") ||
    getHeader(request, "x-real-ip") ||
    request.socket?.remoteAddress ||
    "local"
  );
}

function applyRateLimit(clientKey: string) {
  const now = Date.now();
  const recent = (rateLimitStore.get(clientKey) ?? []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS,
  );

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }

  recent.push(now);
  rateLimitStore.set(clientKey, recent);
  return true;
}

function parseBody(body: unknown): TutorRequest | null {
  if (typeof body === "string") {
    try {
      return JSON.parse(body) as TutorRequest;
    } catch {
      return null;
    }
  }
  if (body && typeof body === "object") {
    return body as TutorRequest;
  }
  return null;
}

function getModePrompt(context: TutorContext) {
  switch (context.kind) {
    case "handbook-page":
      return TUTOR_HANDBOOK_MODE_PROMPT;
    case "question-answer":
      return TUTOR_QUESTION_MODE_PROMPT;
    case "scenario-answer":
      return TUTOR_SCENARIO_MODE_PROMPT;
  }
}

function findReferencedSection(rawMarkdown: string, latestUserMessage: string) {
  const normalizedMessage = latestUserMessage.toLowerCase();
  const headingMatches = Array.from(rawMarkdown.matchAll(/^(#{2,6})\s+(.+)$/gm));
  const matchingHeading = headingMatches.find((match) =>
    normalizedMessage.includes(match[2].trim().toLowerCase()),
  );

  if (!matchingHeading || matchingHeading.index === undefined) {
    return "";
  }

  const currentHeadingIndex = headingMatches.indexOf(matchingHeading);
  const nextHeading = headingMatches[currentHeadingIndex + 1];
  const start = matchingHeading.index;
  const end = nextHeading?.index ?? rawMarkdown.length;
  return rawMarkdown.slice(start, end).trim();
}

function getContextMetadataBlock(context: TutorContext) {
  const metadataLines = [
    `Title: ${context.pageTitle}`,
    `Topic: ${context.topic}`,
    `Page ID: ${context.pageId}`,
    `Path: ${context.pagePath}`,
  ];

  if (context.kind === "handbook-page") {
    metadataLines.push(`Tier: ${context.tier}`);
    metadataLines.push(`Disciplines: ${context.disciplines.join(", ")}`);
  }

  return metadataLines.join("\n");
}

function getContextQuestionBlock(context: TutorContext) {
  if (context.kind === "handbook-page") {
    if (context.keyQuestions.length === 0) {
      return "";
    }

    return `Key questions:\n${context.keyQuestions.map((question) => `- ${question}`).join("\n")}`;
  }

  if (context.kind === "question-answer") {
    const checklist = context.answerChecklist?.length
      ? `\nAnswer checklist:\n${context.answerChecklist.map((item) => `- ${item}`).join("\n")}`
      : "";
    return `Practice question:\n${context.question}\n\nCanonical answer:\n${context.canonicalAnswer}${checklist}`;
  }

  const checklist = context.answerChecklist?.length
    ? `\nAnswer checklist:\n${context.answerChecklist.map((item) => `- ${item}`).join("\n")}`
    : "";
  const expectedSignals = context.expectedSignals?.length
    ? `\nExpected signals:\n${context.expectedSignals.map((item) => `- ${item}`).join("\n")}`
    : "";

  return [
    `Scenario title: ${context.scenarioTitle}`,
    "",
    "Scenario context:",
    context.scenarioContext,
    "",
    "Follow-up question:",
    context.followUpQuestion,
    "",
    "Canonical answer:",
    context.canonicalAnswer,
    checklist,
    expectedSignals,
  ]
    .filter(Boolean)
    .join("\n");
}

function truncateMarkdown(context: TutorContext, latestUserMessage: string) {
  if (context.rawMarkdown.length <= MAX_MARKDOWN_CHARS) {
    return context.rawMarkdown;
  }

  const openingSections = context.rawMarkdown.slice(0, 16_000).trim();
  const referencedSection = findReferencedSection(context.rawMarkdown, latestUserMessage).slice(0, 10_000);
  const retainedBlocks = [
    "# Retained page identity",
    getContextMetadataBlock(context),
    "",
    "# Retained study context",
    getContextQuestionBlock(context),
    "",
    "# Retained opening sections",
    openingSections,
  ];

  if (referencedSection) {
    retainedBlocks.push("", "# Prioritized referenced section", referencedSection);
  }

  const combined = retainedBlocks.filter(Boolean).join("\n");

  return combined.slice(0, MAX_MARKDOWN_CHARS);
}

function sanitizeContext(context: TutorContext, latestUserMessage: string): TutorContext {
  return {
    ...context,
    rawMarkdown: truncateMarkdown(context, latestUserMessage),
  };
}

function sanitizeMessages(messages: TutorRequestMessage[]) {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .slice(-MAX_MESSAGE_COUNT);
}

function writeSseChunk(response: ApiResponse, value: unknown) {
  response.write?.(`data: ${JSON.stringify(value)}\n\n`);
}

function validateRequestBody(request: TutorRequest | null) {
  if (!request || !request.context || !Array.isArray(request.messages)) {
    return "Invalid tutor request body.";
  }

  let requestSize = 0;
  try {
    requestSize = JSON.stringify(request).length;
  } catch {
    return "Invalid tutor request body.";
  }

  if (requestSize > MAX_REQUEST_BODY_CHARS) {
    return "Tutor request body exceeds size limit.";
  }

  if (request.messages.length === 0) {
    return "Tutor request must include at least one message.";
  }

  const latestUserMessage = [...request.messages].reverse().find((message) => message.role === "user");
  if (!latestUserMessage || !latestUserMessage.content.trim()) {
    return "Tutor request must end with a non-empty user message.";
  }

  return null;
}

export default async function handler(request: ApiRequest, response: ApiResponse) {
  response.setHeader("Content-Type", "application/json");

  if (request.method !== "POST") {
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  if (!process.env.OPENAI_API_KEY) {
    response.status(404).json({ error: "Tutor is not enabled." });
    return;
  }

  const clientKey = getClientKey(request);
  if (!applyRateLimit(clientKey)) {
    response.status(429).json({ error: "Tutor rate limit exceeded." });
    return;
  }

  const body = parseBody(request.body);
  const validationError = validateRequestBody(body);
  if (validationError || !body) {
    response.status(400).json({ error: validationError ?? "Invalid tutor request." });
    return;
  }

  const latestUserMessage = [...body.messages].reverse().find((message) => message.role === "user");
  const sanitizedContext = sanitizeContext(body.context, latestUserMessage?.content ?? "");
  const sanitizedMessages = sanitizeMessages(body.messages);

  const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  try {
    const instructions = [
      TUTOR_GLOBAL_SYSTEM_PROMPT,
      "",
      getModePrompt(sanitizedContext),
      "",
      `Structured context:\n${JSON.stringify(sanitizedContext, null, 2)}`,
    ].join("\n");

    response.setHeader("Content-Type", "text/event-stream");
    response.setHeader("Cache-Control", "no-cache, no-transform");
    response.setHeader("Connection", "keep-alive");

    const stream = await client.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-5",
      instructions,
      stream: true,
      input: sanitizedMessages.map((message) => ({
        type: "message" as const,
        role: message.role,
        content: [{ type: "input_text", text: message.content }],
      })),
    });

    for await (const event of stream) {
      if (event.type === "response.output_text.delta" && event.delta) {
        writeSseChunk(response, { type: "delta", content: event.delta });
      }

      if (event.type === "error") {
        writeSseChunk(response, { type: "error", error: event.message });
      }
    }

    writeSseChunk(response, { type: "done" });
    response.end?.("data: [DONE]\n\n");
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Tutor request failed.";
    if (response.write && response.end) {
      writeSseChunk(response, { type: "error", error: message });
      response.end("data: [DONE]\n\n");
      return;
    }

    response.status(500).json({ error: message });
  }
}
