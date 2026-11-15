# Next Steps

This file is the current execution plan for the repo after the handbook artifacts, in-app handbook viewer, and optional tutor integration landed.

## Current State

The repo now has:

- handbook source content in `systems-handbook/`
- checked-in practice artifacts in `systems-gym/data/`
- checked-in handbook page artifacts in `systems-gym/data/handbook/`
- an in-app handbook viewer in SysGym
- connected handbook -> lesson -> practice navigation
- an optional OpenAI-backed tutor on:
  - handbook pages
  - revealed question answers
  - revealed scenario follow-up answers

The tutor remains optional:

- with no `OPENAI_API_KEY` and no `VITE_TUTOR_ENABLED`, the app still works fully
- handbook reading is not conditional and always exists

## 1. Baseline Verification

Run this first before changing content, routes, or tutor behavior.

```bash
cd systems-gym
npm install
npm run manifest:refresh
npm run content:validate
npm test
npm run build
```

Expected result:

- manifest and handbook artifacts regenerate from `../systems-handbook/`
- content validation passes
- tests pass
- the app builds

## 2. Local Product Checks

Run the app locally:

```bash
cd systems-gym
npm run dev
```

Manual checks:

1. handbook index
   - search and filters work
   - cards link to the right handbook, lesson, and practice routes
2. handbook page
   - markdown renders correctly
   - internal `.md` links rewrite to in-app handbook routes
   - section outline works
   - handbook -> lesson and handbook -> practice CTAs work
3. lessons
   - lesson page opens the correct source handbook page
   - lessons still work with no audio
4. practice
   - tutor is hidden before reveal
   - revealed answers show `Read source page`
   - revealed answers show tutor only when enabled
5. tutor disabled mode
   - no tutor launcher, panel, or dead placeholder appears anywhere
6. tutor enabled mode
   - handbook tutor loads full page context
   - revealed-answer tutor builds on the checked-in answer
   - streamed responses appear progressively

## 3. Deployment Modes

### Static-only deploy

Use this when you want handbook, lessons, practice, and progress with no AI.

Requirements:

- build and deploy `systems-gym/dist/`
- no runtime secrets required

### Static app + optional tutor route

Use this when you also want the in-app tutor.

Requirements:

- deploy `systems-gym/dist/`
- expose a serverless `/api/tutor` route
- set:
  - `OPENAI_API_KEY`
  - optional `OPENAI_MODEL`
    - recommended default: `gpt-5`
    - cost-sensitive fallback: `gpt-5-mini`
  - `VITE_TUTOR_ENABLED=true`

## 4. Highest-Value Remaining Work

The content-generation phase is largely complete. The highest-value remaining work is now product hardening and deployment polish.

### Priority A: Route-level performance

Current build still shows a large bundle warning.

Do next:

- split handbook/tutor surfaces with route-level lazy loading
- consider chunking markdown viewer and tutor UI separately
- verify PWA behavior still works after code splitting

### Priority B: Deployment hardening

Do next:

- document the expected hosting model for `/api/tutor` more concretely
- add environment examples for local + hosted tutor setup
- verify rate limiting behavior on the real hosting target

### Priority C: UI polish

Do next:

- refine handbook page layout on tablet widths
- tune mobile tutor sheet spacing around the bottom nav
- improve tutor loading, stream interruption, and error-copy states

### Priority D: Broader automated coverage

Do next:

- add route-level UI tests for handbook and practice reveal flows
- add tests for tutor streaming parsing
- add smoke tests for disabled vs enabled tutor rendering

## 5. Content Maintenance Loop

When handbook pages change:

```bash
cd systems-gym
npm run manifest:refresh
npm run content:validate
npm test
npm run build
```

Use this same loop after:

- editing handbook markdown
- changing question banks, scenario banks, or lessons
- changing handbook viewer behavior
- changing tutor context assembly

## 6. Optional Audio

Lesson audio is still optional.

Generate audio with Edge TTS:

```bash
cd systems-gym
npm run audio:generate -- --provider edge --lesson hardware-foundations
```

Generate audio with OpenAI TTS:

```bash
cd systems-gym
npm run audio:generate -- --provider openai --lesson hardware-foundations
```

Audio is reinforcement only. Missing audio must never block handbook, lesson, practice, or tutor use.

For local development, keep OpenAI-related values in `systems-gym/.env.local` so you do not need to export them on each command.
