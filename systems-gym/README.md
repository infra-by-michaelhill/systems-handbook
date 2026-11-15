# SysGym

SysGym is a static-first, phone-first practice app for the Systems Handbook. It runs in the browser with local progress storage, checked-in content artifacts, optional generated lesson audio, and an optional server-side tutor endpoint.

This directory assumes the handbook content lives next door in `../systems-handbook/`.

## Quick Start

```bash
npm install
npm run build
npm run dev
```

Run tests with:

```bash
npm test
```

## What Exists

SysGym now has four connected study surfaces:

- `Handbook`: lazy-loaded in-app markdown viewer for handbook pages
- `Practice`: active-recall questions and scenario follow-ups
- `Lessons`: readable lesson scripts with optional audio
- `Progress`: local review and coverage tracking

The handbook, lesson, and practice flows are connected:

- handbook page -> lesson
- handbook page -> page-specific practice
- lesson -> source handbook page
- revealed practice answer -> source handbook page
- optional tutor on handbook pages and revealed answers

## Static Deploy

SysGym is designed for static hosting by default. The handbook viewer, lessons, questions, and scenarios work with no backend and no runtime secrets.

Recommended targets:

- Vercel static deploy
- Netlify
- Cloudflare Pages
- GitHub Pages with SPA fallback

Handbook content is lazy-loaded per page from checked-in JSON artifacts under `public/data/handbook/`. The handbook index route does not preload all page markdown.

If you want the optional tutor feature, deploy with a serverless route for `/api/tutor` and set:

- `OPENAI_API_KEY`
- optional `OPENAI_MODEL`:
  - default: `gpt-5`
  - cost-sensitive fallback: `gpt-5-mini`
- `VITE_TUTOR_ENABLED=true`

Tutor guardrails in the reference implementation:

- per-IP or per-session rate limiting
- request size cap
- message count cap
- deterministic markdown truncation to preserve page identity, key questions, and opening sections
- streamed tutor responses to reduce perceived latency with quality-first model settings

Tutor behavior:

- no `OPENAI_API_KEY` + no `VITE_TUTOR_ENABLED`: no tutor UI appears
- handbook viewer still works fully with tutor disabled
- practice and lessons still work fully with tutor disabled
- tutor sessions stay local to the current page or revealed answer surface and are not persisted

For local development, you can put these values in `systems-gym/.env.local` instead of exporting them for each command. Vite will pick up `VITE_TUTOR_ENABLED`, and the `audio:generate` script now sources `.env.local` automatically when the file exists.

Build output:

```bash
npm run build
```

Deploy the generated `dist/` directory.

## Maintenance Workflow

Refresh the handbook manifest after handbook pages change:

```bash
npm run manifest:refresh
```

Validate checked-in practice artifacts:

```bash
npm run content:validate
```

Typical maintenance flow:

1. Edit handbook pages or checked-in practice artifacts.
2. Run `npm run manifest:refresh`.
3. Run `npm run content:validate`.
4. Run `npm test`.
5. Run `npm run build`.

If handbook markdown changes, `npm run manifest:refresh` also regenerates the checked-in handbook JSON artifacts used by the in-app markdown viewer and tutor context loader.

## Manual Checks

Before deploying, do a quick pass on these flows:

1. handbook index renders without preloading all page markdown
2. handbook page markdown, internal `.md` links, and section outline work
3. handbook page CTAs open the expected lesson or practice route
4. lesson page opens its source handbook page
5. revealed question answer shows `Read source page` and optional tutor only after reveal
6. revealed scenario follow-up shows `Read source page` and optional tutor only after reveal
7. tutor UI disappears entirely when `VITE_TUTOR_ENABLED` is not set

## Optional Audio Generation

Lesson audio is optional. Lessons remain fully usable without it.

Generate audio with Edge TTS:

```bash
npm run audio:generate -- --provider edge --lesson hardware-foundations
```

Requirements:

- `edge-tts` must be installed and available on `PATH`

Generate audio with OpenAI TTS:

```bash
npm run audio:generate -- --provider openai --lesson hardware-foundations
```

Optional OpenAI environment variables:

- `OPENAI_TTS_MODEL`
- `OPENAI_TTS_VOICE`

Generated files are written to `public/audio/`.
