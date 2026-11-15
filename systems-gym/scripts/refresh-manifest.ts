import { promises as fs } from "node:fs";
import path from "node:path";

type PageType = "handbook" | "playbook" | "reference" | "lab";
type Tier = "core" | "advanced" | "appendix";

interface Frontmatter {
  type: PageType;
  tier: Tier;
  disciplines: string[];
  timeToRead: string;
  prereqs: string[];
}

interface PageMeta {
  id: string;
  path: string;
  title: string;
  type: PageType;
  tier: Tier;
  disciplines: string[];
  timeToRead: string;
  prereqs: string[];
  keyQuestions: string[];
  sections: string[];
  hasLab: boolean;
  hasQuestions: boolean;
  hasScenarios: boolean;
  hasLesson: boolean;
  hasAudio: boolean;
  hasHandbookDocument: boolean;
}

interface TopicMeta {
  slug: string;
  name: string;
  description: string;
  pages: PageMeta[];
}

interface ContentManifest {
  generatedAt: string;
  topics: TopicMeta[];
  totalPages: number;
}

const ROOT = path.resolve(process.cwd(), "..", "systems-handbook");
const DATA_DIR = path.resolve(process.cwd(), "data");
const PUBLIC_DATA_DIR = path.resolve(process.cwd(), "public", "data");
const OUTPUT_PATH = path.resolve(DATA_DIR, "content-manifest.json");
const HANDBOOK_OUTPUT_DIR = path.resolve(DATA_DIR, "handbook");
const AUDIO_DIR = path.resolve(process.cwd(), "public", "audio");
const EXCLUDED_ROOTS = new Set([
  ".git",
  ".github",
  "node_modules",
  "dist",
]);

function titleCase(value: string): string {
  return value
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function parseListValue(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === "[]") {
    return [];
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((entry) => entry.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }
  return [];
}

function parseFrontmatter(source: string): Frontmatter | null {
  const match = source.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    return null;
  }

  const lines = match[1].split("\n");
  const result: Partial<Frontmatter> = {};
  let currentListKey: keyof Frontmatter | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      continue;
    }

    if (line.startsWith("  - ") || line.startsWith("- ")) {
      if (!currentListKey) {
        continue;
      }
      const value = line.replace(/^\s*-\s*/, "").trim();
      const list = (result[currentListKey] as string[] | undefined) ?? [];
      list.push(value);
      result[currentListKey] = list as never;
      continue;
    }

    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    currentListKey = null;

    switch (key) {
      case "type":
        result.type = value as PageType;
        break;
      case "tier":
        result.tier = value as Tier;
        break;
      case "time-to-read":
        result.timeToRead = value;
        break;
      case "disciplines":
        if (value) {
          result.disciplines = parseListValue(value);
        } else {
          result.disciplines = [];
          currentListKey = "disciplines";
        }
        break;
      case "prereqs":
        if (value) {
          result.prereqs = parseListValue(value);
        } else {
          result.prereqs = [];
          currentListKey = "prereqs";
        }
        break;
      default:
        break;
    }
  }

  if (!result.type || !result.tier || !result.timeToRead) {
    return null;
  }

  return {
    type: result.type,
    tier: result.tier,
    disciplines: result.disciplines ?? [],
    timeToRead: result.timeToRead,
    prereqs: result.prereqs ?? [],
  };
}

function extractSections(source: string): string[] {
  return Array.from(source.matchAll(/^##\s+(.+)$/gm)).map((match) => match[1].trim());
}

function stripFrontmatter(source: string): string {
  return source.replace(/^---\n[\s\S]*?\n---\n*/, "");
}

function slugifyHeading(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function extractHandbookSections(source: string) {
  return Array.from(source.matchAll(/^(#{2,6})\s+(.+)$/gm)).map((match) => ({
    id: slugifyHeading(match[2].trim()),
    title: match[2].trim(),
    level: match[1].length,
  }));
}

function extractKeyQuestions(source: string): string[] {
  const keyQuestionsMatch = source.match(
    /^## Key Questions[\s\S]*?(?=^##\s|\Z)/m,
  );
  if (!keyQuestionsMatch) {
    return [];
  }

  return Array.from(keyQuestionsMatch[0].matchAll(/^\d+\.\s+(.+)$/gm)).map((match) =>
    match[1].trim(),
  );
}

async function readJson<T>(filePath: string): Promise<T> {
  const source = await fs.readFile(filePath, "utf8");
  return JSON.parse(source) as T;
}

async function collectFiles(dir: string, predicate: (filePath: string) => boolean) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_ROOTS.has(entry.name)) {
        continue;
      }
      results.push(...(await collectFiles(fullPath, predicate)));
      continue;
    }

    if (predicate(fullPath)) {
      results.push(fullPath);
    }
  }

  return results;
}

async function buildArtifactMaps() {
  const questionFiles = await collectFiles(
    path.join(DATA_DIR, "questions"),
    (filePath) => filePath.endsWith(".json"),
  );
  const scenarioFiles = await collectFiles(
    path.join(DATA_DIR, "scenarios"),
    (filePath) => filePath.endsWith(".json"),
  );
  const lessonFiles = await collectFiles(
    path.join(DATA_DIR, "lessons"),
    (filePath) => filePath.endsWith(".json"),
  );

  const questionsByPagePath = new Set<string>();
  const scenariosByPagePath = new Set<string>();
  const lessonsByPageId = new Map<string, { id: string; pagePath: string }>();

  for (const filePath of questionFiles) {
    const bank = await readJson<{ questions: Array<{ pagePath: string }> }>(filePath);
    for (const question of bank.questions) {
      questionsByPagePath.add(question.pagePath);
    }
  }

  for (const filePath of scenarioFiles) {
    const bank = await readJson<{ scenarios: Array<{ relatedPages: string[] }> }>(filePath);
    for (const scenario of bank.scenarios) {
      for (const pagePath of scenario.relatedPages) {
        scenariosByPagePath.add(pagePath);
      }
    }
  }

  for (const filePath of lessonFiles) {
    const lesson = await readJson<{ id: string; pageId: string; pagePath: string }>(filePath);
    lessonsByPageId.set(lesson.pageId, { id: lesson.id, pagePath: lesson.pagePath });
  }

  return {
    questionsByPagePath,
    scenariosByPagePath,
    lessonsByPageId,
  };
}

async function copyDirectory(sourceDir: string, targetDir: string) {
  await fs.rm(targetDir, { recursive: true, force: true });
  await fs.mkdir(targetDir, { recursive: true });
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }

    const sourcePath = path.join(sourceDir, entry.name);
    const targetPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectory(sourcePath, targetPath);
    } else {
      await fs.copyFile(sourcePath, targetPath);
    }
  }
}

async function writeHandbookDocument(options: {
  id: string;
  topic: string;
  pagePath: string;
  title: string;
  frontmatter: Frontmatter;
  keyQuestions: string[];
  markdown: string;
}) {
  const { id, topic, pagePath, title, frontmatter, keyQuestions, markdown } = options;
  const pageSlug = id.split("/").at(-1) ?? id;
  const outputDir = path.join(HANDBOOK_OUTPUT_DIR, topic);
  const outputPath = path.join(outputDir, `${pageSlug}.json`);
  const rawMarkdown = stripFrontmatter(markdown).trim();
  const document = {
    id,
    topic,
    pageId: id,
    pagePath,
    title,
    type: frontmatter.type,
    tier: frontmatter.tier,
    disciplines: frontmatter.disciplines,
    timeToRead: frontmatter.timeToRead,
    prereqs: frontmatter.prereqs,
    keyQuestions,
    rawMarkdown,
    sections: extractHandbookSections(rawMarkdown),
  };

  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
}

async function buildManifest() {
  const markdownFiles = await collectFiles(ROOT, (filePath) => filePath.endsWith(".md"));
  const { questionsByPagePath, scenariosByPagePath, lessonsByPageId } =
    await buildArtifactMaps();
  const audioFiles = new Set(await fs.readdir(AUDIO_DIR).catch(() => []));
  const topics = new Map<string, TopicMeta>();
  await fs.rm(HANDBOOK_OUTPUT_DIR, { recursive: true, force: true });

  for (const filePath of markdownFiles) {
    const relativePath = path.relative(ROOT, filePath);
    const segments = relativePath.split(path.sep);

    if (segments.length < 2) {
      continue;
    }

    const topicSlug = segments[0];
    if (EXCLUDED_ROOTS.has(topicSlug)) {
      continue;
    }

    const markdown = await fs.readFile(filePath, "utf8");
    const frontmatter = parseFrontmatter(markdown);
    if (!frontmatter) {
      continue;
    }

    const relativePosixPath = relativePath.split(path.sep).join("/");
    const id = relativePosixPath.replace(/\.md$/, "");
    const titleMatch = markdown.match(/^#\s+(.+)$/m);
    const title = titleMatch?.[1].trim() ?? path.basename(relativePath, ".md");
    const sections = extractSections(markdown);
    const keyQuestions = extractKeyQuestions(markdown);
    const lesson = lessonsByPageId.get(id);
    const hasAudio = lesson
      ? audioFiles.has(`${lesson.id}.mp3`) || audioFiles.has(`${lesson.id}.wav`)
      : false;

    const topic = topics.get(topicSlug) ?? {
      slug: topicSlug,
      name: titleCase(topicSlug),
      description: `${titleCase(topicSlug)} handbook material.`,
      pages: [],
    };

    topic.pages.push({
      id,
      path: relativePosixPath,
      title,
      type: frontmatter.type,
      tier: frontmatter.tier,
      disciplines: frontmatter.disciplines,
      timeToRead: frontmatter.timeToRead,
      prereqs: frontmatter.prereqs,
      keyQuestions,
      sections,
      hasLab: sections.includes("Labs"),
      hasQuestions: questionsByPagePath.has(relativePosixPath),
      hasScenarios: scenariosByPagePath.has(relativePosixPath),
      hasLesson: Boolean(lesson),
      hasAudio,
      hasHandbookDocument: true,
    });

    await writeHandbookDocument({
      id,
      topic: topicSlug,
      pagePath: relativePosixPath,
      title,
      frontmatter,
      keyQuestions,
      markdown,
    });

    topics.set(topicSlug, topic);
  }

  const sortedTopics = Array.from(topics.values())
    .map((topic) => ({
      ...topic,
      pages: topic.pages.sort((a, b) => a.path.localeCompare(b.path)),
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));

  const manifest: ContentManifest = {
    generatedAt: new Date().toISOString(),
    topics: sortedTopics,
    totalPages: sortedTopics.reduce((sum, topic) => sum + topic.pages.length, 0),
  };

  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await copyDirectory(DATA_DIR, PUBLIC_DATA_DIR);
  console.log(`Wrote ${manifest.totalPages} pages across ${manifest.topics.length} topics to data/content-manifest.json`);
}

void buildManifest().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
