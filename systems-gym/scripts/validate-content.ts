import { promises as fs } from "node:fs";
import path from "node:path";

interface ContentManifest {
  topics: Array<{
    slug: string;
    pages: Array<{
      id: string;
      path: string;
      hasLesson: boolean;
      hasAudio: boolean;
      hasHandbookDocument: boolean;
    }>;
  }>;
}

interface QuestionBank {
  topic: string;
  questions: Array<{
    id: string;
    pageId: string;
    pagePath: string;
    relatedPages: string[];
    sourceSections: string[];
  }>;
}

interface ScenarioBank {
  topic: string;
  scenarios: Array<{
    id: string;
    relatedPages: string[];
    followUps: Array<{
      id: string;
    }>;
  }>;
}

interface LessonScript {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  title: string;
  script: string;
  sections: Array<{
    title: string;
    text: string;
    startPercent: number;
  }>;
}

interface HandbookDocument {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  title: string;
  rawMarkdown: string;
  sections: Array<{
    id: string;
    title: string;
    level: number;
  }>;
}

const ROOT = process.cwd();
const REPO_ROOT = path.resolve(ROOT, "..", "systems-handbook");
const DATA_DIR = path.resolve(ROOT, "data");
const AUDIO_DIR = path.resolve(ROOT, "public", "audio");

async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
}

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectFiles(fullPath)));
    } else if (entry.name.endsWith(".json")) {
      results.push(fullPath);
    }
  }
  return results;
}

function fail(errors: string[]): never {
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

async function validate() {
  const errors: string[] = [];
  const manifest = await readJson<ContentManifest>(path.join(DATA_DIR, "content-manifest.json"));
  const manifestPages = manifest.topics.flatMap((topic) => topic.pages);
  const pagePathSet = new Set(manifestPages.map((page) => page.path));
  const pageIdSet = new Set(manifestPages.map((page) => page.id));
  const seenIds = new Map<string, string>();
  const lessonByPageId = new Map<string, LessonScript>();
  const handbookByPageId = new Map<string, HandbookDocument>();
  const audioFiles = new Set(await fs.readdir(AUDIO_DIR).catch(() => []));

  for (const page of manifestPages) {
    const absolutePagePath = path.resolve(REPO_ROOT, page.path);
    try {
      await fs.access(absolutePagePath);
    } catch {
      errors.push(`Manifest page path does not exist: ${page.path}`);
    }
  }

  const questionFiles = await collectFiles(path.join(DATA_DIR, "questions"));
  for (const filePath of questionFiles) {
    const bank = await readJson<QuestionBank>(filePath);
    if (!bank.topic || !Array.isArray(bank.questions)) {
      errors.push(`Invalid question bank shape: ${path.relative(ROOT, filePath)}`);
      continue;
    }
    for (const question of bank.questions) {
      if (!question.id || !question.pageId || !question.pagePath) {
        errors.push(`Question missing required fields in ${path.relative(ROOT, filePath)}`);
        continue;
      }
      if (seenIds.has(question.id)) {
        errors.push(`Duplicate artifact id ${question.id} in ${path.relative(ROOT, filePath)} and ${seenIds.get(question.id)}`);
      } else {
        seenIds.set(question.id, path.relative(ROOT, filePath));
      }
      if (!pageIdSet.has(question.pageId)) {
        errors.push(`Question ${question.id} references missing pageId ${question.pageId}`);
      }
      if (!pagePathSet.has(question.pagePath)) {
        errors.push(`Question ${question.id} references missing pagePath ${question.pagePath}`);
      }
      for (const relatedPage of question.relatedPages ?? []) {
        if (!pagePathSet.has(relatedPage)) {
          errors.push(`Question ${question.id} has invalid relatedPage ${relatedPage}`);
        }
      }
      if (!Array.isArray(question.sourceSections)) {
        errors.push(`Question ${question.id} has invalid sourceSections`);
      }
    }
  }

  const scenarioFiles = await collectFiles(path.join(DATA_DIR, "scenarios"));
  for (const filePath of scenarioFiles) {
    const bank = await readJson<ScenarioBank>(filePath);
    if (!bank.topic || !Array.isArray(bank.scenarios)) {
      errors.push(`Invalid scenario bank shape: ${path.relative(ROOT, filePath)}`);
      continue;
    }
    for (const scenario of bank.scenarios) {
      if (seenIds.has(scenario.id)) {
        errors.push(`Duplicate artifact id ${scenario.id} in ${path.relative(ROOT, filePath)} and ${seenIds.get(scenario.id)}`);
      } else {
        seenIds.set(scenario.id, path.relative(ROOT, filePath));
      }
      for (const relatedPage of scenario.relatedPages ?? []) {
        if (!pagePathSet.has(relatedPage)) {
          errors.push(`Scenario ${scenario.id} has invalid relatedPage ${relatedPage}`);
        }
      }
      for (const followUp of scenario.followUps ?? []) {
        if (seenIds.has(followUp.id)) {
          errors.push(`Duplicate artifact id ${followUp.id} in ${path.relative(ROOT, filePath)} and ${seenIds.get(followUp.id)}`);
        } else {
          seenIds.set(followUp.id, path.relative(ROOT, filePath));
        }
      }
    }
  }

  const lessonFiles = await collectFiles(path.join(DATA_DIR, "lessons"));
  for (const filePath of lessonFiles) {
    const lesson = await readJson<LessonScript>(filePath);
    if (!lesson.id || !lesson.pageId || !lesson.pagePath || !lesson.title) {
      errors.push(`Invalid lesson script shape: ${path.relative(ROOT, filePath)}`);
      continue;
    }
    if (seenIds.has(lesson.id)) {
      errors.push(`Duplicate artifact id ${lesson.id} in ${path.relative(ROOT, filePath)} and ${seenIds.get(lesson.id)}`);
    } else {
      seenIds.set(lesson.id, path.relative(ROOT, filePath));
    }
    if (!pageIdSet.has(lesson.pageId)) {
      errors.push(`Lesson ${lesson.id} references missing pageId ${lesson.pageId}`);
    }
    if (!pagePathSet.has(lesson.pagePath)) {
      errors.push(`Lesson ${lesson.id} references missing pagePath ${lesson.pagePath}`);
    }
    if (!Array.isArray(lesson.sections) || lesson.sections.length === 0) {
      errors.push(`Lesson ${lesson.id} has no sections`);
    }
    lessonByPageId.set(lesson.pageId, lesson);
  }

  const handbookFiles = await collectFiles(path.join(DATA_DIR, "handbook"));
  for (const filePath of handbookFiles) {
    const document = await readJson<HandbookDocument>(filePath);
    if (
      !document.id ||
      !document.pageId ||
      !document.pagePath ||
      !document.title ||
      typeof document.rawMarkdown !== "string"
    ) {
      errors.push(`Invalid handbook document shape: ${path.relative(ROOT, filePath)}`);
      continue;
    }
    if (document.id !== document.pageId) {
      errors.push(`Handbook document ${document.id} must match pageId ${document.pageId}`);
    }
    if (document.topic !== document.pageId.split("/")[0]) {
      errors.push(`Handbook document ${document.id} has mismatched topic ${document.topic}`);
    }
    if (!pageIdSet.has(document.pageId)) {
      errors.push(`Handbook document ${document.id} references missing pageId ${document.pageId}`);
    }
    if (!pagePathSet.has(document.pagePath)) {
      errors.push(`Handbook document ${document.id} references missing pagePath ${document.pagePath}`);
    }
    if (!Array.isArray(document.sections)) {
      errors.push(`Handbook document ${document.id} has invalid sections`);
    }
    handbookByPageId.set(document.pageId, document);
  }

  for (const page of manifestPages) {
    const lesson = lessonByPageId.get(page.id);
    if (page.hasLesson && !lesson) {
      errors.push(`Manifest marks ${page.id} as hasLesson but no lesson exists`);
    }
    if (!page.hasLesson && lesson) {
      errors.push(`Manifest marks ${page.id} as missing lesson but lesson ${lesson.id} exists`);
    }
    if (page.hasAudio) {
      if (!lesson) {
        errors.push(`Manifest marks ${page.id} as hasAudio but no lesson exists`);
      } else if (
        !audioFiles.has(`${lesson.id}.mp3`) &&
        !audioFiles.has(`${lesson.id}.wav`)
      ) {
        errors.push(`Manifest marks ${page.id} as hasAudio but no audio file exists for lesson ${lesson.id}`);
      }
    }
    if (page.hasHandbookDocument && !handbookByPageId.has(page.id)) {
      errors.push(`Manifest marks ${page.id} as hasHandbookDocument but no handbook document exists`);
    }
    if (!page.hasHandbookDocument && handbookByPageId.has(page.id)) {
      errors.push(`Manifest marks ${page.id} as missing handbook document but one exists`);
    }
  }

  if (errors.length > 0) {
    fail(errors);
  }

  console.log(
    `Validated ${manifestPages.length} manifest pages, ${questionFiles.length} question banks, ${scenarioFiles.length} scenario banks, ${lessonFiles.length} lesson files, and ${handbookFiles.length} handbook documents.`,
  );
}

void validate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
