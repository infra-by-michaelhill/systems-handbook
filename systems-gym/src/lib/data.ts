import manifest from "../../data/content-manifest.json";
import type {
  ContentManifest,
  HandbookDocument,
  LessonScript,
  PageMeta,
  PracticeFollowUpItem,
  PracticeItem,
  PracticeQuestionItem,
  QuestionBank,
  ScenarioBank,
  Tier,
  TopicMeta,
} from "./types";

const MANIFEST = manifest as ContentManifest;
const lessonCache = new Map<string, LessonScript>();
const handbookCache = new Map<string, HandbookDocument>();

async function fetchJson<T>(resourcePath: string): Promise<T | null> {
  const response = await fetch(resourcePath);
  if (!response.ok) {
    if (response.status === 404) {
      return null;
    }
    throw new Error(`Unable to load ${resourcePath}: ${response.status}`);
  }
  return (await response.json()) as T;
}

function getTopicMap() {
  return new Map(MANIFEST.topics.map((topic) => [topic.slug, topic]));
}

function getPageMap() {
  const entries = MANIFEST.topics.flatMap((topic) =>
    topic.pages.map((page) => [page.id, page] as const),
  );
  return new Map(entries);
}

export function getContentManifest(): ContentManifest {
  return MANIFEST;
}

export function getTopics(): TopicMeta[] {
  return MANIFEST.topics;
}

export function getTopic(slug: string): TopicMeta | undefined {
  return getTopicMap().get(slug);
}

export function getPageMeta(pageId: string): PageMeta | undefined {
  return getPageMap().get(pageId);
}

export async function loadHandbookDocument(pageId: string): Promise<HandbookDocument | null> {
  const cached = handbookCache.get(pageId);
  if (cached) {
    return cached;
  }

  const [topic, pageSlug] = pageId.split("/");
  if (!topic || !pageSlug) {
    return null;
  }

  const document = await fetchJson<HandbookDocument>(
    `/data/handbook/${topic}/${pageSlug}.json`,
  );
  if (document) {
    handbookCache.set(pageId, document);
  }
  return document;
}

export async function loadHandbookDocumentsForTopic(
  topicSlug: string,
): Promise<HandbookDocument[]> {
  const topic = getTopic(topicSlug);
  if (!topic) {
    return [];
  }

  const documents = (
    await Promise.all(
      topic.pages
        .filter((page) => page.hasHandbookDocument)
        .map((page) => loadHandbookDocument(page.id)),
    )
  ).filter(Boolean) as HandbookDocument[];

  documents.forEach((document) => handbookCache.set(document.pageId, document));
  return documents.sort((a, b) => a.title.localeCompare(b.title));
}

export async function loadQuestionBank(topic: string): Promise<QuestionBank | null> {
  return fetchJson<QuestionBank>(`/data/questions/${topic}.json`);
}

export async function loadScenarioBank(topic: string): Promise<ScenarioBank | null> {
  return fetchJson<ScenarioBank>(`/data/scenarios/${topic}.json`);
}

export async function loadLessonScript(
  topic: string,
  lessonId: string,
): Promise<LessonScript | null> {
  const cached = lessonCache.get(lessonId);
  if (cached) {
    return cached;
  }

  const lesson = await fetchJson<LessonScript>(`/data/lessons/${topic}/${lessonId}.json`);
  if (lesson) {
    lessonCache.set(lesson.id, lesson);
  }
  return lesson;
}

export async function loadAllLessonScripts(): Promise<LessonScript[]> {
  const topics = getTopics();
  const lessons = (
    await Promise.all(
      topics.flatMap((topic) =>
        topic.pages
          .filter((page) => page.hasLesson)
          .map((page) => loadLessonScript(topic.slug, page.id.split("/").at(-1) ?? page.id)),
      ),
    )
  ).filter(Boolean) as LessonScript[];

  lessons.forEach((lesson) => lessonCache.set(lesson.id, lesson));
  return lessons.sort((a, b) => a.title.localeCompare(b.title));
}

export async function loadLessonById(lessonId: string): Promise<LessonScript | null> {
  const lessons = await loadAllLessonScripts();
  return lessons.find((lesson) => lesson.id === lessonId) ?? null;
}

function toQuestionPracticeItem(
  topicSlug: string,
  page: PageMeta,
  question: QuestionBank["questions"][number],
): PracticeQuestionItem {
  return {
    id: question.id,
    kind: "question",
    topic: topicSlug,
    pageId: page.id,
    pagePath: page.path,
    pageTitle: page.title,
    tier: question.tier,
    disciplines: question.disciplines,
    tags: question.tags,
    difficulty: question.difficulty,
    draft: question.draft,
    prompt: question.question,
    answer: question.answer,
    answerChecklist: question.answerChecklist,
    sourceSections: question.sourceSections,
    relatedPages: question.relatedPages,
    practiceMode: question.practiceMode ?? "recall",
  };
}

function toFollowUpPracticeItem(
  topicSlug: string,
  page: PageMeta,
  scenario: ScenarioBank["scenarios"][number],
  followUp: ScenarioBank["scenarios"][number]["followUps"][number],
  followUpIndex: number,
  followUpTotal: number,
): PracticeFollowUpItem {
  return {
    id: followUp.id,
    kind: "followup",
    topic: topicSlug,
    pageId: page.id,
    pagePath: page.path,
    pageTitle: page.title,
    tier: page.tier as Tier,
    disciplines: scenario.disciplines,
    tags: scenario.tags,
    difficulty: scenario.difficulty,
    draft: scenario.draft,
    scenarioId: scenario.id,
    scenarioTitle: scenario.title,
    scenarioContext: scenario.context,
    scenarioMode: scenario.mode,
    followUpIndex,
    followUpTotal,
    prompt: followUp.question,
    answer: followUp.answer,
    answerChecklist: followUp.answerChecklist,
    expectedSignals: followUp.expectedSignals,
    hint: followUp.hint,
    relatedPages: scenario.relatedPages,
  };
}

export async function loadPracticeItemsForTopic(
  topicSlug: string,
): Promise<PracticeItem[]> {
  const topic = getTopic(topicSlug);
  if (!topic) {
    return [];
  }

  const pageByPath = new Map(topic.pages.map((page) => [page.path, page]));
  const [questionBank, scenarioBank] = await Promise.all([
    loadQuestionBank(topicSlug),
    loadScenarioBank(topicSlug),
  ]);

  const questionItems =
    questionBank?.questions.flatMap((question) => {
      const page = pageByPath.get(question.pagePath);
      return page ? [toQuestionPracticeItem(topicSlug, page, question)] : [];
    }) ?? [];

  const scenarioItems =
    scenarioBank?.scenarios.flatMap((scenario) => {
      const primaryPage =
        scenario.relatedPages
          .map((pagePath) => pageByPath.get(pagePath))
          .find(Boolean) ?? topic.pages[0];
      return scenario.followUps.map((followUp, index) =>
        toFollowUpPracticeItem(
          topicSlug,
          primaryPage,
          scenario,
          followUp,
          index + 1,
          scenario.followUps.length,
        ),
      );
    }) ?? [];

  return [...questionItems, ...scenarioItems];
}
