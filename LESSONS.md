# Handbook + Lesson Quality Upgrade Plan

**Goal:** Make this repo the highest-signal learning system possible for taking a senior engineer to elite staff+ judgment across these systems domains.

**Date:** 2026-03-15

---

## Core Decision

This plan replaces the old "just rewrite the lesson scripts" approach.

We are not optimizing for prettier audio or longer scripts. We are optimizing for:

- a high-signal handbook that stands on its own as an operational reference
- high-signal lessons that teach the handbook material better than the handbook alone can
- one coherent system where handbook, lessons, audio, practice, and tutor all reinforce the same technical model

The content contract is:

- `handbook` = canonical technical source
- `lessons` = best teaching layer
- `audio` = spoken adaptation of lessons

That means:

- if a lesson upgrade adds a new hard fact, threshold, command pattern, failure signature, or decision boundary, add it to the handbook first
- if a lesson upgrade improves explanation, sequencing, analogy, synthesis, or "why this matters" framing, it can live only in the lesson
- audio must never introduce unique technical claims not present in the lesson or handbook

This is the only model that keeps the app coherent, because:

- the handbook viewer reads handbook artifacts
- the tutor is grounded in handbook-page context
- lessons and audio live in the app as a separate teaching artifact

If the handbook stays thin while lessons become richer, the product fragments. This plan is explicitly designed to avoid that.

---

## Current State

There are currently **191 lesson files** across 18 topics in `systems-gym/data/lessons/`.

Topic counts:

| Topic | Lessons |
|------|--------:|
| cloud-infrastructure | 6 |
| compute-platforms | 19 |
| data-systems | 11 |
| debugging | 9 |
| distributed-systems | 6 |
| foundational-texts | 7 |
| hardware | 15 |
| linux | 22 |
| ml-systems | 15 |
| networking | 13 |
| observability | 8 |
| orchestration | 10 |
| release-engineering | 7 |
| security | 7 |
| service-architecture | 6 |
| software-engineering | 16 |
| sre | 7 |
| systems-programming | 7 |

The current system is already strong in structure:

- handbook pages are readable and operational
- lessons are available for all covered pages
- handbook pages, lessons, practice, and tutor are connected in-app

The gap is not "there are no lessons."  
The gap is "many lessons are not yet as strong as the best handbook pages could support."

---

## Program Size

This is a large paired rewrite program, not a lightweight lesson refresh.

- Wave 1: `84` paired handbook pages and lessons
- Wave 2: `48` paired handbook pages and lessons
- Wave 3: `59` paired handbook pages and lessons
- Total: `191` paired handbook pages and lessons

Recommended working batch size:

- Wave 1: `4-6` pages
- Wave 2: `4-6` pages
- Wave 3: `5-8` pages, except `foundational-texts`

The unit of execution is a reviewed topic batch, not a single prompt or a raw file count.

---

## Artifact Roles

### Handbook

Location:

- `systems-handbook/<topic>/*.md`

Job:

- durable technical truth
- operational reference
- canonical mechanism, thresholds, commands, and failure signatures

### Lessons

Location:

- `systems-gym/data/lessons/<topic>/*.json`

Job:

- teach the handbook better than raw reference prose can
- sequence ideas for understanding
- make the mental model memorable and reusable
- emphasize what matters most

### Audio

Location:

- `systems-gym/public/audio/*.mp3`

Job:

- spoken delivery of lesson content
- reinforcement, not separate knowledge

### Practice and Tutor

Locations:

- `systems-gym/data/questions/*.json`
- `systems-gym/data/scenarios/*.json`
- `systems-gym/api/tutor.ts`

Job:

- stress-test and reinforce the same canonical model
- never drift from handbook truth

---

## Non-Negotiable Rules

1. Handbook-first for substantive technical content.
2. Lessons may add pedagogy, not unsupported facts.
3. Audio may adapt wording for speech, but may not add unique technical claims.
4. A lesson is allowed to be better teaching than the handbook. It is not allowed to be a more authoritative source than the handbook.
5. Meta/index/reference-style pages should stay compact. Do not fake depth where the source page should remain a map, not a lecture.

---

## Two Quality Bars

## A. Handbook Quality Bar

Use this when uplifting canonical source pages.

Every upgraded handbook page should, where the topic warrants it, include:

- one clear mental model
- 2-5 specific numbers or thresholds that change engineering judgment
- 1-2 concrete diagnostic entry points
- 1-2 observable failure signatures
- a real decision boundary or tradeoff rule
- commands, metrics, and failure modes written at operator resolution

Rules:

- every number must be defensible and scoped
- if a threshold depends on environment, say so
- prefer ranges and decision criteria over fake precision
- keep reference pages compact

Good examples of canonical additions:

- "NVLink 4 delivers 900 GB/s bidirectional, PCIe Gen5 x16 delivers 64 GB/s; that gap determines when tensor parallelism is viable."
- "If LLC miss rate exceeds 10% on this workload, expect DRAM pressure to dominate."
- "First check: `nvidia-smi -q -d ECC` and `dmesg | grep -i xid`."

## B. Lesson Quality Bar

Use this after the handbook page is strong enough to support it.

Lessons come in two classes.

### Deep Operational Lesson

Use for:

- core handbook pages
- advanced mechanism pages
- topics where operators need mental models plus action patterns

Target:

- `estimatedDuration`: `8m` to `12m`
- 4 sections
- spoken-runtime target, not arbitrary character count
- usually 1,000-1,800 words depending on topic density

Must include:

- one strong framing mental model
- the 2-4 most important numbers from the handbook
- what breaks and how it looks
- the first thing a strong engineer would check
- explicit decision guidance where a choice exists

Allowed lesson-only additions:

- better sequencing
- stronger pedagogy
- analogies
- comparison between strong and weak mental models
- emphasis on what matters most

Not allowed lesson-only additions:

- new thresholds not present in the handbook
- new commands not present in the handbook
- new failure signatures not present in the handbook
- new architectural claims not grounded by the handbook

### Compact Conceptual Lesson

Use for:

- reference-like pages
- meta pages
- reading guides
- narrow appendix pages

Target:

- `estimatedDuration`: `4m` to `6m`
- 3 sections
- concise but still useful

Must include:

- what this page is for
- the core idea
- where to apply it or what to read next

Do not force artificial numbers or commands into these pages.

---

## What We Are Actually Upgrading

This plan upgrades **both**:

1. the handbook pages that need richer operational substance
2. the lesson scripts that need richer teaching quality

This is not a lesson-only rewrite.

It is also not a handbook-only rewrite.

It is a paired rewrite where each artifact gets better at its own job.

---

## Execution Order

Run the program in three waves.

### Wave 1: Highest-Leverage Systems Substrate

1. `ml-systems`
2. `hardware`
3. `compute-platforms`
4. `linux`
5. `networking`

Why first:

- these domains carry the densest performance, reliability, and diagnostic reasoning
- they also drive many of the current lesson weaknesses

### Wave 2: Control Planes and Service Behavior

6. `data-systems`
7. `observability`
8. `orchestration`
9. `distributed-systems`
10. `service-architecture`
11. `sre`

Why second:

- these topics benefit heavily from clearer decision frameworks and stronger failure signatures

### Wave 3: Cross-Cutting and Compact Domains

12. `release-engineering`
13. `security`
14. `cloud-infrastructure`
15. `systems-programming`
16. `software-engineering`
17. `debugging`
18. `foundational-texts`

Why third:

- still important, but lower leverage than the substrate/control-plane layers
- several pages are narrower or more compact by design

---

## Batch Workflow

For each topic, do this exact sequence:

1. audit handbook pages and existing lessons
2. classify pages:
   - `deep operational`
   - `compact conceptual`
   - use `LESSON_REFERENCE_APPENDIX.md` as the starting point, then override where the current handbook shape makes that classification wrong
3. uplift handbook pages first
4. regenerate handbook artifacts:
   - `cd systems-gym && npm run manifest:refresh`
5. rewrite lessons from the upgraded handbook
6. validate:
   - `npm run content:validate`
   - `npm test`
   - `npm run build`
7. optionally regenerate audio for changed lessons
8. manually review:
   - handbook page in markdown
   - lesson in app
   - tutor answer on that page
   - one related question or scenario if available

---

## Reference Appendix

Use [LESSON_REFERENCE_APPENDIX.md](/Users/michaelhill/src/systems-handbook/LESSON_REFERENCE_APPENDIX.md) as the companion input for this plan.

That appendix exists to preserve the useful topic-specific work from the old lesson-only prompt set without reintroducing the old architectural mistake.

Use it for:

- per-topic batch order
- suggested page classification
- candidate numbers, thresholds, commands, and failure signatures worth promoting into the handbook

Do not use it as:

- a second source of truth
- a reason to skip handbook-first promotion
- a license to inject unsupported facts into lessons

---

## Reusable Prompt A — Handbook Uplift Batch

Use this prompt first for each topic batch.

```text
Work from the repo root.

You are doing a paired handbook + lesson quality upgrade.
In this step, upgrade the canonical handbook pages first.

Input:
- SECTION=`TOPIC`
- PAGES=`page-a.md,page-b.md,...`
- REFERENCE_APPENDIX=`LESSON_REFERENCE_APPENDIX.md#topic-section`

Files to edit:
- handbook source pages under `systems-handbook/SECTION/`

Goals:
- strengthen the handbook as the canonical technical source
- add only high-leverage facts that improve engineering judgment
- preserve the repo's handbook style and document contract
- use the appendix as candidate input, not as unquestioned truth

For each page:
- keep the existing page type and frontmatter contract intact
- preserve the existing structure unless a small structural change materially improves clarity
- add, where warranted:
  - 2-5 specific numbers or thresholds
  - 1-2 diagnostic entry points
  - 1-2 observable failure signatures
  - a concrete decision boundary
- use ranges and scoped heuristics instead of fake precision
- include commands, metrics, and signals only when they materially improve the page
- keep relative markdown links valid

Hard rule:
- this page becomes the canonical source for any new hard fact used later in lessons, audio, practice, or tutor grounding

Do not:
- turn reference/index pages into bloated handbooks
- add unsupported claims
- add trivia that does not improve design, debugging, or operations

After writing:
- cd `systems-gym`
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any issues
```

---

## Reusable Prompt B — Lesson Uplift Batch

Use this only after the corresponding handbook pages have been upgraded.

```text
Work from the repo root.

You are rewriting lesson scripts to be the best teaching content in the world
for each topic. Think of these as mini-lectures from the best professor you
have ever had — someone who makes complex systems feel inevitable rather than
overwhelming.

Input:
- SECTION=`TOPIC`
- LESSONS=`lesson-a.json,lesson-b.json,...`
- REFERENCE_APPENDIX=`LESSON_REFERENCE_APPENDIX.md#topic-section`

Files to edit:
- lesson scripts under `systems-gym/data/lessons/SECTION/`
- source pages under `systems-handbook/SECTION/` are the canonical reference

For each lesson:
- do not change `id`, `topic`, `pageId`, `pagePath`, or `title`
- rewrite `script`, `sections`, and `estimatedDuration`

---

THE TEACHING MANDATE

Your job is to TEACH, not summarize. A summary says "TCP has congestion
control." A lesson says "TCP was designed in an era when a dropped packet
almost certainly meant congestion, not corruption — and that assumption
baked a specific behavior into every network stack on earth."

Write like you are talking to a smart friend. Use "you" and "we." Ask
rhetorical questions. Say "here is why that matters" and "let me say that
again differently." The listener should feel like they are learning from a
person, not reading documentation.

Every lesson must:

1. MAP FIRST, THEN TERRITORY. Before diving into detail, give the learner
   a quick aerial view — the major pieces and how they relate. Not a
   detailed explanation, just enough so they know what is coming and where
   each piece fits. Then zoom in and teach each piece properly. This is
   called an advance organizer and it is one of the most effective
   techniques in learning science. It means the learner is never lost
   when you go deep because they already have the shape of the whole
   system in their head.

   For example, for the Kubernetes control plane: "There are really four
   moving parts — the API server that gates every request, etcd that
   persists state, controllers that reconcile, and watches that fan
   changes out. Let us trace a request through all of them." Then dive in.

2. EXPLAIN WHY BEFORE WHAT. Before you explain how something works, explain
   why it exists — what problem it solved, what came before it, what would
   happen without it. Motivation is the single strongest driver of long-term
   retention. People remember answers to questions they were already asking.

   This applies at every level. Before explaining the whole system, explain
   why the system exists. Before explaining a specific component, explain
   why that component was designed the way it was. "etcd uses Raft" is a
   fact. "Kubernetes needs every controller to agree on what the current
   state is, which means it needs a linearizable store, which is why it
   uses a consensus protocol like Raft — and that choice is why disk
   latency matters so much" is teaching. The WHY is what lets the learner
   reason about systems they have never seen.

3. USE NARRATIVE, NOT TEMPLATES. The right structure depends on the topic.
   Some lessons need historical context. Some need a "wrong mental model vs
   right mental model" arc. Some need to walk through a failure scenario
   step by step. Some need to build up from first principles. Choose the
   structure that makes THIS topic click, not a one-size-fits-all template.

4. MAKE THE NUMBERS LAND. Do not list numbers — teach with them. "etcd fsync
   under 10ms is healthy" is a fact. "When etcd fsync crosses 50ms, every
   controller in the cluster starts falling behind because the write path IS
   the convergence path — the scheduler cannot bind a pod until etcd confirms
   the write" is teaching. Connect every number to a consequence the learner
   can feel.

5. USE REPETITION AND ELABORATION. When you introduce a critical concept,
   come back to it. Restate it in different words. Show it from a different
   angle. Connect it to something earlier. The science is clear: spaced
   repetition within a single lesson dramatically improves retention. Do not
   say something important once and move on. Say it, develop it, and then
   echo it later when the learner has more context to appreciate it.

6. USE CONCRETE EXAMPLES AND SCENARIOS. Abstract principles do not stick.
   "Admission webhooks can block deploys" is abstract. "Imagine your policy
   engine's backing service goes down during a deployment surge — now every
   API request that matches it hangs for 10 seconds" is concrete. Whenever
   you state a principle, immediately ground it in a specific situation the
   learner can visualize.

7. CREATE MOMENTS OF INSIGHT. The best lessons contain at least one moment
   where the listener thinks "oh, THAT is why it works that way." These
   moments happen when you connect something the learner already knows to
   something they did not expect. Plan for these moments. They are what
   make a lesson memorable.

8. CONNECT TO THE LARGER SYSTEM. Staff+ engineers need to see how each
   piece fits into the bigger picture. When teaching etcd, connect it to
   consensus. When teaching TCP, connect it to the application behavior
   it causes. When teaching cgroups, connect them to the scheduling and
   isolation decisions that depend on them. These cross-references build
   the web of understanding that separates deep expertise from isolated
   knowledge of individual components.

9. SURFACE THE TRADEOFFS, NOT JUST THE MECHANISMS. Senior engineers do not
   just need to know how something works — they need to understand the
   design tradeoffs that shaped it and the operational tradeoffs they will
   face when running it. Why was this design chosen over the alternatives?
   What did it sacrifice? When does that sacrifice bite you? This is the
   level of understanding that lets someone make architectural decisions,
   not just operate existing systems.

10. NAME THE COMMON MISUNDERSTANDING. For almost every systems topic, there
   is a prevalent wrong mental model that even experienced engineers carry.
   Name it explicitly. "Most people think X, but actually Y, and here is
   why that distinction matters in production." Correcting a misconception
   is one of the most powerful teaching moves because it creates a clear
   before/after in the learner's mind.

11. EARN THE DURATION. A 10-minute lesson must contain 10 minutes of genuine
   insight. If you cannot fill the time with real teaching, make the lesson
   shorter and be honest about the duration. A brilliant 5-minute lesson is
   better than a padded 10-minute one.

---

SCRIPT LENGTH AND DURATION GUIDANCE

These lessons are read AND listened to as audio. The script field is the
primary content. Write enough to genuinely teach the topic:

- Simple focused topics: 400-600 words, estimatedDuration 5m-7m
- Standard operational topics: 800-1200 words, estimatedDuration 8m-12m
- Complex or broad topics (foundations, deep systems): 1200-2000 words,
  estimatedDuration 12m-20m

Match length to the complexity of what you are teaching, not to a template.
A lesson on "units and measurements" should be short and punchy. A lesson
on "Linux foundations" covering the scheduler, memory management, VFS,
namespaces, cgroups, and syscalls must be long enough to actually teach
each concept — not just name them.

---

SECTIONS

Sections are navigation markers for the audio player. Each section should
have a descriptive title and a 1-3 sentence summary in the `text` field.
Use as many sections as the content naturally requires:

- 3-4 sections for focused topics
- 5-8 sections for broad or complex topics

`startPercent` values must be monotonically increasing starting from 0,
roughly evenly distributed across the script content.

---

WHAT MAKES A LESSON ELITE

Read the handbook page thoroughly. Then ask: if I had 15 minutes with a
sharp engineer who has never seen this topic, how would I actually teach
them? Not what would I tell them — how would I build their understanding
from the ground up so they could reason about novel situations they have
never encountered?

The target learner is a senior engineer growing toward staff+. They are
smart, technical, and impatient with hand-waving. But they may be
encountering this specific topic for the first time or filling gaps in
their mental model. The lesson should respect their intelligence while
assuming nothing about their prior knowledge of THIS topic. Start simple,
build fast, go deep.

Elite lessons share these traits:
- The listener feels like they UNDERSTAND, not just that they were told
- Complex ideas feel simple by the end, not because they were dumbed down
  but because the explanation built the right scaffolding first
- The lesson contains at least one moment where the listener thinks "oh,
  THAT is why it works that way"
- Key ideas are revisited — introduced simply, then deepened later with
  more context, so the repetition reinforces rather than bores
- Numbers are connected to consequences, not listed as trivia
- Abstract concepts are immediately grounded in concrete scenarios the
  learner can visualize ("imagine you are on-call and you see...")
- The tone is conversational and human — the listener feels like they are
  learning from a brilliant colleague, not reading a textbook
- The listener could explain the core idea to someone else after hearing
  the lesson once
- Design tradeoffs are surfaced — not just "how it works" but "why it
  was designed this way and what was sacrificed"
- Cross-system connections are drawn — the learner sees how this piece
  fits into the larger infrastructure they operate
- A common misconception is named and corrected, giving the learner a
  clear upgrade to their mental model

Anti-patterns to avoid:
- Opening with a definition or framework instead of a question or scenario
- Listing facts without connecting them to each other or to consequences
- Stating a conclusion first and then justifying it (teach toward the
  conclusion instead — let the listener arrive there with you)
- Using passive academic voice ("it should be noted that...") instead of
  direct address ("here is what catches people...")
- Covering too many ideas at the same depth — go deep on fewer things
  rather than shallow on everything
- Treating the listener as a beginner who needs to be spoken down to —
  respect their intelligence, just build the specific knowledge they lack
- Writing content that sounds impressive but does not actually change how
  the learner thinks about or operates the system
- Ending a lesson by listing commands or facts without maintaining the
  teaching voice — if the lesson teaches through narrative, the ending
  should too. Walk through a diagnostic scenario, do not just list tools.
- Treating the architecture as a given instead of a set of design choices.
  Ask WHY at the system level, not just at the component level. Why was
  this system designed this way? What alternatives existed? What was the
  tradeoff? This is what makes the difference between knowing Kubernetes
  and understanding distributed orchestration.

---

HARD RULES

- Every fact, number, threshold, command, and technical claim must come
  from the corresponding handbook page. No exceptions.
- Do not invent history that is not in the handbook. If the handbook does
  not cover the origin story, teach the mechanism instead.
- Do not pad. If a topic is narrow, write a short excellent lesson.
- Do not write in the style of a reference card or cheat sheet. Write in
  the style of a great teacher talking to a smart person.

After writing:
- cd `systems-gym`
- run `npm run content:validate`
- run `npm test`
- run `npm run build`
- fix any issues
```

---

## Reusable Prompt C — Audio Regeneration Batch

Use this after a lesson batch is complete.

```text
Work inside `systems-gym/`.

Regenerate audio for the following upgraded lessons:
- `LESSON_IDS`

Requirements:
- use the lesson script as the source
- do not introduce spoken content that is not present in the lesson JSON
- keep filenames and lesson/audio mapping consistent with the current app

Use either:
- `npm run audio:generate -- --provider edge --lesson LESSON_ID`
- or OpenAI TTS if configured locally

After writing:
- verify the lesson page still resumes position correctly
- verify missing audio still degrades gracefully for lessons without regenerated audio
```

---

## Reusable Prompt D — Alignment Audit Batch

Use this after each topic is upgraded.

```text
Work from the repo root.

Audit the following upgraded topic for cross-artifact alignment:
- SECTION=`TOPIC`

Check:
- handbook pages
- lesson scripts
- any question/scenario banks that reference the upgraded pages
- tutor grounding behavior on the upgraded handbook pages and revealed answers

Goals:
- find handbook/lesson drift
- find stale practice content that is now too weak relative to the upgraded source
- find wording that would confuse the tutor because the lesson and handbook frame the topic differently

Deliver:
- a findings-first review
- precise file references
- the minimum required follow-up edits
```

---

## Topic-by-Topic Execution Matrix

Use the prompts above in this order:

| Wave | Topic | Lesson Count | Default Treatment |
|------|------|-------------:|-------------------|
| 1 | ml-systems | 15 | mostly deep operational |
| 1 | hardware | 15 | mostly deep operational |
| 1 | compute-platforms | 19 | mostly deep operational |
| 1 | linux | 22 | mostly deep operational |
| 1 | networking | 13 | mostly deep operational |
| 2 | data-systems | 11 | mixed |
| 2 | observability | 8 | mixed |
| 2 | orchestration | 10 | mixed |
| 2 | distributed-systems | 6 | mixed |
| 2 | service-architecture | 6 | mixed |
| 2 | sre | 7 | mixed |
| 3 | release-engineering | 7 | mixed |
| 3 | security | 7 | mixed |
| 3 | cloud-infrastructure | 6 | mixed |
| 3 | systems-programming | 7 | mixed |
| 3 | software-engineering | 16 | mixed |
| 3 | debugging | 9 | mixed, keep concise |
| 3 | foundational-texts | 7 | compact conceptual |

Notes:

- `foundational-texts` should stay compact and high-signal. Do not force pseudo-operational depth into reading-guide pages.
- `debugging` lessons should be operational, but often compact.
- `linux`, `hardware`, `ml-systems`, `compute-platforms`, and `networking` should receive the deepest treatment first.
- use `LESSON_REFERENCE_APPENDIX.md` for topic-specific batch order, candidate canonical additions, and the initial page-classification pass

---

## Manual Review Checklist

After each topic batch, do this review before moving on:

### Handbook Review

- Do the new numbers improve reasoning, or are they just impressive?
- Are thresholds scoped, or falsely universal?
- Do commands point at meaningful first checks?
- Would a strong engineer trust this as a reference page during live work?

### Lesson Review

- Does the lesson teach better than the page, not just repeat it?
- Is the pacing better than the handbook?
- Does it surface the most important tradeoffs clearly?
- Does it avoid introducing unsupported facts?
- Does the estimated duration match the actual spoken size?

### Product Review

- open the handbook page in the app
- open the linked lesson in the app
- ask the tutor a page-grounded question
- confirm the tutor answer aligns with the handbook
- if the page has questions or scenarios, review at least one to catch stale framing

---

## Definition of Done

This program is done only when all of the following are true:

1. Handbook pages are strong enough to stand alone as elite operational references.
2. Lessons are strong enough to teach the same material better than reference prose alone can.
3. Audio is regenerated from the improved lessons where desired.
4. Tutor grounding remains aligned because substantive facts live in the handbook.
5. Practice content is not obviously stale relative to the upgraded source material.

If a lesson becomes excellent by introducing facts that the handbook does not contain, the batch is **not done**.

If the handbook becomes excellent but the lesson remains a thin restatement, the batch is **not done**.

Both artifacts must improve, but they must improve in different ways.

---

## First Implementation Pass

Start here:

1. `ml-systems`
2. `hardware`
3. `compute-platforms`

For each of those topics:

1. read the corresponding section in `LESSON_REFERENCE_APPENDIX.md`
2. run Prompt A on the highest-value handbook pages first
3. run Prompt B on the corresponding lesson files
4. optionally run Prompt C for changed lessons
5. run Prompt D to catch drift before moving on

Those three domains will establish the canonical pattern for the rest of the repo.
