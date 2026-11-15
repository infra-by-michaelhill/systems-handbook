import { promises as fs } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

interface LessonScript {
  id: string;
  topic: string;
  title: string;
  script: string;
  sections: Array<{
    title: string;
    text: string;
  }>;
}

const ROOT = process.cwd();
const LESSONS_DIR = path.resolve(ROOT, "data", "lessons");
const OUTPUT_DIR = path.resolve(ROOT, "public", "audio");

function parseArgs() {
  const values = process.argv.slice(2);
  const args = new Map<string, string>();
  const flags = new Set<string>();

  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) {
      continue;
    }
    const next = values[index + 1];
    if (!next || next.startsWith("--")) {
      flags.add(value);
      continue;
    }
    args.set(value, next);
    index += 1;
  }

  return {
    provider: args.get("--provider") ?? "edge",
    topic: args.get("--topic"),
    lessonId: args.get("--lesson"),
    voice: args.get("--voice"),
    overwrite: flags.has("--overwrite"),
  };
}

async function collectLessonFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await collectLessonFiles(fullPath)));
    } else if (entry.name.endsWith(".json")) {
      results.push(fullPath);
    }
  }
  return results;
}

async function loadLessons(filters: { topic?: string; lessonId?: string }) {
  const files = await collectLessonFiles(LESSONS_DIR);
  const lessons = await Promise.all(
    files.map(async (filePath) => JSON.parse(await fs.readFile(filePath, "utf8")) as LessonScript),
  );

  return lessons.filter((lesson) => {
    if (filters.topic && lesson.topic !== filters.topic) {
      return false;
    }
    if (filters.lessonId && lesson.id !== filters.lessonId) {
      return false;
    }
    return true;
  });
}

function buildNarration(lesson: LessonScript) {
  const sections = lesson.sections
    .map((section) => `${section.title}. ${section.text}`)
    .join("\n\n");
  return `${lesson.title}.\n\n${lesson.script}\n\n${sections}`;
}

async function generateWithOpenAI(
  lesson: LessonScript,
  outputPath: string,
  voice: string,
) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is required for --provider openai");
  }

  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL ?? "gpt-4o-mini-tts",
      voice,
      format: "mp3",
      input: buildNarration(lesson),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI TTS failed for ${lesson.id}: ${response.status} ${body}`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  await fs.writeFile(outputPath, bytes);
}

async function generateWithEdge(
  lesson: LessonScript,
  outputPath: string,
  voice: string,
) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      "edge-tts",
      ["--voice", voice, "--text", buildNarration(lesson), "--write-media", outputPath],
      { stdio: "inherit" },
    );

    child.on("error", (error) => {
      reject(
        new Error(
          `edge-tts command failed to start. Install edge-tts and ensure it is on PATH. Original error: ${error.message}`,
        ),
      );
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`edge-tts exited with code ${code} for ${lesson.id}`));
      }
    });
  });
}

async function main() {
  const args = parseArgs();
  const provider = args.provider.toLowerCase();
  const voice =
    args.voice ??
    (provider === "openai" ? process.env.OPENAI_TTS_VOICE ?? "alloy" : "en-US-AriaNeural");
  const lessons = await loadLessons({ topic: args.topic, lessonId: args.lessonId });

  if (lessons.length === 0) {
    console.log("No lessons matched the requested filters.");
    return;
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  for (const lesson of lessons) {
    const outputPath = path.join(OUTPUT_DIR, `${lesson.id}.mp3`);
    if (!args.overwrite) {
      try {
        await fs.access(outputPath);
        console.log(`Skipping ${lesson.id}; audio already exists. Use --overwrite to replace it.`);
        continue;
      } catch {
        // Continue and generate.
      }
    }

    console.log(`Generating audio for ${lesson.id} with ${provider}...`);
    if (provider === "openai") {
      await generateWithOpenAI(lesson, outputPath, voice);
    } else if (provider === "edge") {
      await generateWithEdge(lesson, outputPath, voice);
    } else {
      throw new Error(`Unsupported provider: ${provider}. Use --provider edge or --provider openai.`);
    }
  }

  console.log(`Audio generation completed for ${lessons.length} lesson(s).`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
