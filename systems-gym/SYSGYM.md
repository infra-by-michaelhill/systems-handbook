# SysGym

An active-practice companion for the Systems Handbook.

SysGym is not a SaaS product. It is a self-hosted study app for one person, or for someone else to deploy for themselves. It should feel like a lightweight gym for systems learning:

- open it on your phone
- do a short review session
- work through an operational scenario
- optionally listen to a lesson while walking or commuting

The app should be static-first, deterministic, and simple to deploy, with any AI path kept strictly optional.

---

## Overview

SysGym turns the handbook into four connected study modes:

| Mode | Purpose |
|------|---------|
| **Handbook** | Read handbook pages in-app with source-faithful markdown rendering |
| **Practice** | Questions and scenarios for active recall and systems reasoning |
| **Lessons** | Readable lesson scripts for every page, with optional audio when generated |
| **Progress** | Simple local progress tracking, review due counts, and path coverage |

This is a phone-first, single-user app:

- no login
- no database
- no content generation during app build

Default mode still has no required backend. The only server-side path is the optional tutor endpoint.

All learning content other than optional audio and optional tutor responses is checked into source control.

---

## Principles

### 1. Personal-tool simplicity
This should stay closer to a study notebook with a polished UI than to a product platform.

### 2. Deterministic builds
If the JSON artifacts are in the repo, the app should build and deploy with no external services.

### 3. Active recall over passive reading
The app should bias toward:

- answer before reveal
- command-first reasoning where appropriate
- short, frequent review

### 4. Path-aware study
The app should help the learner move through:

- Core Systems Path
- Site Reliability Engineering
- AI Infrastructure Engineering
- HPC Systems Engineering

without needing a giant filter surface.

### 5. Optional audio
Audio is reinforcement, not the core of the system. Missing audio must never block use of the app.

---

## Product Shape

### Home
The home screen should answer:

- what is due today?
- what should I do next?
- where am I in the core path or specialization path?

### Practice
One route, one core workflow, two modes:

- questions
- scenarios

The UI should use a mode toggle rather than separate app sections that feel duplicated.

### Handbook
Handbook pages should be readable directly in the app:

- lazy-load one checked-in handbook artifact at a time
- preserve source page structure and internal links
- connect directly into lessons and page-specific practice
- optionally expose a page-grounded tutor

### Lessons
Lesson scripts are always available. Audio is shown only if it exists.

Lessons are a teaching-layer artifact, not the canonical technical source:

- handbook pages hold the hard facts, thresholds, commands, and failure signatures
- lessons reorganize and teach that material better
- audio is a spoken adaptation of lessons, not a third knowledge source

### Progress
Simple local stats and coverage. No analytics-grade telemetry.

---

## Architecture

```text
systems-handbook/
  handbook markdown
  PATHS.md

systems-gym/
  checked-in artifacts
    ├── data/content-manifest.json
    ├── data/handbook/**/*.json
    ├── data/questions/*.json
    ├── data/scenarios/*.json
    └── data/lessons/**/*.json
  optional generated media
    └── public/audio/**/*.mp3
  optional server route
    └── api/tutor.ts
  Vite + React + TypeScript + React Router
  vite-plugin-pwa
  localStorage progress
  lazy-loaded JSON artifacts
  optional audio player
  optional OpenAI-backed tutor
```

### Runtime model

- app shell loads quickly
- handbook index loads manifest metadata only
- handbook pages lazy-load exactly one page artifact
- practice data is lazy-loaded by topic or path
- progress is stored in localStorage
- question and scenario practice work offline after first load
- audio is cached on demand
- tutor is server-side only and appears only when enabled

---

## Tech Stack

| Layer | Choice | Why |
|------|--------|-----|
| Framework | Vite + React + TypeScript | Simple static SPA, fast dev server, minimal framework weight |
| Routing | React Router | Enough structure without extra framework complexity |
| Styling | Tailwind CSS | Fast mobile-first UI work |
| PWA | `vite-plugin-pwa` | Straightforward offline support for a static app |
| State | localStorage + custom hooks | Enough persistence for a personal study tool |
| Review engine | Modified SM-2 | Familiar and sufficient for spaced repetition |
| Audio | HTML5 Audio | Native and simple |
| Optional TTS | Edge TTS or OpenAI TTS | Only for lesson audio generation |
| Optional Tutor | OpenAI via server route | Page-grounded help without exposing API keys |
| Hosting | Static host, or static host + serverless route | Static by default, optional tutor when desired |

---

## Directory Structure

```text
systems-gym/
├── data/
│   ├── content-manifest.json
│   ├── handbook/
│   │   ├── hardware/
│   │   └── ...
│   ├── questions/
│   │   ├── hardware.json
│   │   └── ...
│   ├── scenarios/
│   │   ├── hardware.json
│   │   └── ...
│   └── lessons/
│       ├── hardware/
│       │   ├── foundations.json
│       │   └── ...
│       └── ...
├── public/
│   ├── data/handbook/          # mirrored handbook artifacts for runtime lazy loading
│   ├── audio/                  # optional, not required for the app to work
│   ├── icons/
│   └── manifest.webmanifest
├── api/
│   └── tutor.ts                # optional, only used when tutor is enabled
├── scripts/
│   ├── refresh-manifest.ts
│   ├── validate-content.ts
│   └── generate-audio.ts
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── routes/
│   │   ├── HomePage.tsx
│   │   ├── HandbookIndexPage.tsx
│   │   ├── HandbookPage.tsx
│   │   ├── PracticePage.tsx
│   │   ├── LessonsPage.tsx
│   │   ├── LessonPage.tsx
│   │   └── ProgressPage.tsx
│   ├── components/
│   │   ├── Nav.tsx
│   │   ├── MarkdownViewer.tsx
│   │   ├── HandbookOutline.tsx
│   │   ├── HandbookTutor.tsx
│   │   ├── PracticeAnswerTutor.tsx
│   │   ├── QuestionCard.tsx
│   │   ├── ScenarioFlow.tsx
│   │   ├── AudioPlayer.tsx
│   │   ├── TutorPanel.tsx
│   │   ├── TutorComposer.tsx
│   │   └── TutorMessageList.tsx
│   ├── lib/
│   │   ├── types.ts
│   │   ├── data.ts
│   │   ├── handbook.ts
│   │   ├── config.ts
│   │   ├── tutor.ts
│   │   ├── tutor-context.ts
│   │   ├── tutor-prompts.ts
│   │   ├── sm2.ts
│   │   ├── storage.ts
│   │   ├── filters.ts
│   │   └── hooks/
│   │       ├── useProgress.ts
│   │       ├── useReviewQueue.ts
│   │       ├── useAudioPlayer.ts
│   │       └── useTutorSession.ts
│   ├── content/
│   │   └── paths.ts           # manual TS representation of the reading paths
│   └── styles/
│       └── index.css
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## Artifact Model

All core learning artifacts are checked into source control.

### 1. Content Manifest

Machine-readable index of handbook pages.

```typescript
interface ContentManifest {
  generatedAt: string;
  topics: TopicMeta[];
  totalPages: number;
}

interface TopicMeta {
  slug: string;
  name: string;
  description: string;
  pages: PageMeta[];
}

interface PageMeta {
  id: string;                  // "hardware/foundations"
  path: string;                // "hardware/foundations.md"
  title: string;
  type: "handbook" | "playbook" | "reference" | "lab";
  tier: "core" | "advanced" | "appendix";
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
}
```

### 2. Question Banks

One file per topic.

```typescript
interface QuestionBank {
  topic: string;
  generatedAt: string;
  questions: Question[];
}

interface Question {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  pageTitle: string;
  question: string;
  answer: string;
  tier: "core" | "advanced";
  disciplines: string[];
  tags: string[];
  difficulty: 1 | 2 | 3;
  relatedPages: string[];
  sourceSections: string[];
  answerChecklist?: string[];
  draft?: boolean;
  practiceMode?: "recall" | "command-first";
}
```

Notes:

- `draft?: boolean` is the only governance marker in v1
- no `reviewed/locked` workflow
- no editorial system

### 3. Scenario Banks

One file per topic.

```typescript
interface ScenarioBank {
  topic: string;
  generatedAt: string;
  scenarios: Scenario[];
}

interface Scenario {
  id: string;
  topic: string;
  title: string;
  context: string;
  relatedPages: string[];
  disciplines: string[];
  tags: string[];
  difficulty: 1 | 2 | 3;
  mode: "analysis" | "command-first";
  followUps: FollowUp[];
  draft?: boolean;
}

interface FollowUp {
  id: string;
  question: string;
  answer: string;
  hint?: string;
  answerChecklist?: string[];
  expectedSignals?: string[];
}
```

### 4. Lesson Scripts

One file per page.

```typescript
interface LessonScript {
  id: string;
  topic: string;
  pageId: string;
  pagePath: string;
  title: string;
  estimatedDuration: string;
  script: string;
  sections: ScriptSection[];
  draft?: boolean;
}

interface ScriptSection {
  title: string;
  text: string;
  startPercent: number;
}
```

### 5. Path Definitions

Do not create a separate machine-readable paths artifact in v1.

Instead, keep a small checked-in TypeScript file:

`src/content/paths.ts`

It should define:

- Core Systems Path
- Site Reliability Engineering Specialization
- AI Infrastructure Engineering Specialization
- HPC Systems Engineering Specialization

This is intentionally simple. It can be kept in sync with `PATHS.md` manually.

### 6. Local Progress

```typescript
interface ProgressStore {
  version: number;
  items: Record<string, ItemProgress>;
  lessonProgress: Record<string, LessonProgress>;
}

interface ItemProgress {
  id: string;
  type: "question" | "followup";
  topicSlug: string;
  pageId: string;
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReview: string;
  lastReview?: string;
  history: ReviewEntry[];
}

interface ReviewEntry {
  date: string;
  score: 1 | 2 | 3 | 4 | 5;
  draftAnswer?: string;
}

interface LessonProgress {
  lessonId: string;
  completed: boolean;
  lastPosition: number;
  lastPlayed?: string;
  playCount: number;
}
```

Do not add separate session telemetry in v1. Dashboard history should be derived from review timestamps.

---

## Practice Model

### Questions

Each question session should follow this loop:

1. show question
2. optionally write a short answer or checklist
3. reveal answer
4. compare against answer checklist and source sections
5. self-score 1–5
6. advance

Optional v1 feature:

- `strict mode`
  - require a short typed answer before reveal

### Scenarios

Scenarios should be shorter than labs and more structured than flashcards.

Two scenario styles:

- `analysis`
  - triage → diagnose → fix → prevent
- `command-first`
  - what would you check first?
  - what signals or commands matter?
  - then diagnose and mitigate

Each follow-up is scored independently and enters the review system as its own item.

### Paths

The app should treat paths as first-class study units.

Core path behavior:

- `Fresh Start` should follow Core Systems Path order
- path mode should allow focusing on:
  - core
  - SRE
  - AI infra
  - HPC

---

## Filters and Smart Modes

Keep the filter surface small in v1.

### Manual filters

- topic
- path
- mode (`questions` or `scenarios`)

### Smart modes

- `Review Due`
- `Quick Drill`
- `Fresh Start`
- `Deep Dive`
- `Core Path`
- `Current Specialization`

If more filter dimensions are needed later, add them after real usage proves the need.

---

## Lessons and Audio

Lesson scripts are part of the core app.

Audio is optional.

Rules:

- missing audio must never be treated as missing content
- lesson pages should work with script text alone
- audio should be generated only for the lessons you actually want
- audio should be cached on first play, not preloaded

---

## Maintenance Workflow

This is not a content pipeline for app builds. It is a maintenance workflow for checked-in artifacts.

### Normal build

```bash
npm install
npm run build
```

No API keys required.

### Maintenance scripts

#### `refresh-manifest.ts`
Reads handbook markdown and refreshes `data/content-manifest.json`.

#### `validate-content.ts`
Checks:

- every referenced page exists
- every artifact ID is unique
- links and `relatedPages` are valid
- lesson references resolve
- optional audio references are valid when present

#### `generate-audio.ts`
Optional.

Reads checked-in lesson scripts and generates MP3 files into `public/audio/`.

No question, scenario, or lesson generation script belongs in v1.

If artifacts are authored with external help, that happens outside the app build and the resulting JSON is committed to git.

---

## Deployment

### Recommended

- Vercel static deploy
- Netlify
- Cloudflare Pages
- GitHub Pages

### Requirements

- static build only
- no server features
- no runtime secrets
- offline-ready PWA

### Offline behavior

- practice works offline after first load
- lessons work offline after first load
- uncached audio shows a clear fallback message if offline

---

## Build Prompts

The prompts below are intentionally consolidated. This should be built in a small number of cohesive phases, not a long chain of tiny scaffolding prompts.

---

### Prompt 1: Scaffold the App

```text
Create a new Vite + React + TypeScript project in `systems-gym/` at the root of this repo.

Requirements:
- Use Vite with React and TypeScript
- Add React Router
- Add Tailwind CSS
- Add `vite-plugin-pwa`
- Create this structure:
  - `src/routes/`
  - `src/components/`
  - `src/lib/`
  - `src/content/`
  - `data/`
  - `scripts/`
  - `public/audio/`
  - `public/icons/`
- Add placeholder routes:
  - `/`
  - `/practice`
  - `/lessons`
  - `/lessons/:lessonId`
  - `/progress`
- Add a mobile-first root layout with bottom navigation
- Add a web app manifest and placeholder icons
- The app should run with `npm run dev`

Constraints:
- No backend
- No SSR
- No API routes
- No content generation logic
```

---

### Prompt 2: Types, Sample Data, Core Engine

```text
Implement the core data model and local study engine for SysGym.

Requirements:
1. Create `src/lib/types.ts` using the schemas from `systems-gym/SYSGYM.md`:
   - ContentManifest
   - QuestionBank / Question
   - ScenarioBank / Scenario / FollowUp
   - LessonScript
   - ProgressStore
2. Add sample checked-in JSON under `data/` so the app can render real content.
3. Create `src/content/paths.ts` with:
   - Core Systems Path
   - Site Reliability Engineering
   - AI Infrastructure Engineering
   - HPC Systems Engineering
4. Implement:
   - `src/lib/data.ts`
   - `src/lib/sm2.ts`
   - `src/lib/storage.ts`
   - `src/lib/filters.ts`
   - `src/lib/hooks/useProgress.ts`
   - `src/lib/hooks/useReviewQueue.ts`
5. Use lazy loading for per-topic question and scenario banks.
6. Add vitest tests for:
   - SM-2 behavior
   - filter behavior
   - path membership helpers

Design constraints:
- `draft?: boolean` is the only content governance flag
- no separate session telemetry
- no source-hash or stale-content machinery in v1
- no heavy filter surface
```

---

### Prompt 3: Practice UI

```text
Build the `/practice` route as the core of SysGym.

Requirements:
1. Use a mode toggle for:
   - Questions
   - Scenarios
2. Add a compact top control area with:
   - smart mode picker
   - topic picker
   - path picker
3. Build `QuestionCard`:
   - show question
   - optional short-answer input before reveal
   - optional strict mode that requires input before reveal
   - reveal answer
   - show answer checklist and related pages when present
   - score 1–5
   - auto-advance
4. Build `ScenarioFlow`:
   - one follow-up at a time
   - support `analysis` and `command-first` modes
   - allow short notes before reveal
   - show expected signals/checklist after reveal
   - score each follow-up individually
5. Make the UI mobile-first and fast.

Do not split practice into multiple nested route trees.
```

---

### Prompt 4: Lessons and Optional Audio

```text
Build the lesson experience for SysGym.

Requirements:
1. `LessonsPage`:
   - list lessons by topic or path
   - show duration, completion, play count
   - support path-aware sorting
2. `LessonPage`:
   - show script sections even if audio does not exist
   - if audio exists, render the audio player
   - if audio is missing, show a clear fallback
3. Build `AudioPlayer`:
   - HTML5 audio
   - speed controls
   - save position in localStorage
   - handle missing audio gracefully
4. Build `useAudioPlayer`

Audio must be optional. Lessons remain useful without it.
```

---

### Prompt 5: Home and Progress

```text
Build the home and progress views.

Requirements:
1. Home page:
   - show due count
   - show current streak
   - show the next recommended action
   - show quick buttons:
     - Review Due
     - Quick Drill
     - Continue Core Path
     - Continue Current Specialization
2. Progress page:
   - summary cards
   - topic coverage
   - path coverage
   - weakest items
   - lesson progress
   - export/import/reset progress
3. Derive charts and summaries from `ItemProgress.history`
   rather than maintaining separate session telemetry.

Prefer lightweight CSS/SVG visuals over heavy chart libraries.
```

---

### Prompt 6: Maintenance Scripts, PWA, and Final Polish

```text
Finalize SysGym for static deployment and offline use.

Requirements:
1. Add maintenance scripts:
   - `scripts/refresh-manifest.ts`
   - `scripts/validate-content.ts`
   - `scripts/generate-audio.ts`
2. `refresh-manifest.ts`
   - parse the handbook markdown from the parent repo
   - build `data/content-manifest.json`
3. `validate-content.ts`
   - verify artifact shape
   - verify IDs are unique
   - verify links and `relatedPages`
   - verify lesson references
4. `generate-audio.ts`
   - optional only
   - read checked-in lesson scripts
   - generate audio files into `public/audio/`
   - support Edge TTS and OpenAI TTS
5. Finalize `vite-plugin-pwa`:
   - precache app shell
   - cache JSON artifacts
   - cache audio on demand
6. Add accessibility and mobile polish:
   - keyboard support
   - visible focus states
   - color is not the only signal
   - large tap targets
7. Add `systems-gym/README.md` with:
   - quick start
   - static deploy instructions
   - maintenance workflow
   - optional audio generation

The final app must be deployable as a fully static site with no runtime secrets.
```

---

## Content Sizing Estimates

| Metric | Estimate |
|------|----------|
| Handbook/playbook pages | ~170 |
| Questions | ~2,500 |
| Scenarios | ~80 |
| Scenario follow-ups | ~320 |
| Total scoreable items | ~2,820 |
| Lesson scripts | ~200 |
| JSON data size | ~5-10 MB total |
| Audio files | optional, potentially ~2-4 GB for full coverage |

Implications:

- topic banks must be lazy-loaded
- audio should never be part of the default payload

---

## Future Enhancements

Not part of v1:

- custom question authoring in the UI
- embedded handbook viewer
- adaptive difficulty
- notifications or reminders
- optional AI tutor
- sync beyond local export/import
