# System Design Map

**English** · [Русский](README.ru.md)

A site for system design interviews by [Ivan Rykov](https://www.linkedin.com/in/rykovia/):
16 interactive labs, a skill map, study plans, calculators and flashcards in English and Russian.
It grew out of Donne Martin's [The System Design Primer](https://github.com/donnemartin/system-design-primer), rewritten and updated for 2026. In every
lab you change the settings right in the browser and see what happens and why. The table below shows what changed.

### [Open the site](https://butyavk.github.io/system-design/) · [Skill map](https://butyavk.github.io/system-design/start/skill-map/) · [Study plan](https://butyavk.github.io/system-design/start/study-plan/) · [What's new](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/skill-map-en-dark.png">
  <img src=".github/readme/skill-map-en-light.png" alt="The skill map: every topic in a tree that reads left to right, from the basics to practice problems, with lines from each topic to the topics it builds on.">
</picture>

## What's different from the original

| | Original | This site |
|---|---|---|
| Format | One long README | 14 sections plus About, sidebar, full-text search, dark mode |
| Languages | English (+ community translations) | English and Russian, kept in sync page by page |
| Currency | Mostly 2017–2019 | Updated: HTTP/3, Kafka-style logs, distributed SQL, Valkey/Redis 8, SLOs, edge compute, OWASP Top 10:2025… |
| New topics | — | Object storage, event streaming, rate limiting, resilience patterns, observability, API styles, service meshes, consistent hashing, consensus and coordination, LLM-powered systems |
| Navigation | Table of contents | A skill map of every topic with its prerequisites, your progress, skipped topics and what to read next, shared with a study plan for 1–2 weeks, 3–6 weeks or 2–3 months |
| Numbers | Static 2012 latency table | 2026 latency numbers with sources, interactive explorer, availability and estimation calculators |
| Flashcards | Anki decks to download | 150 on-site flashcards with spaced repetition, plus Anki decks in English and Russian exported from the same cards |
| Diagrams | PNG images | Mermaid diagrams that follow the light/dark theme, stay readable on phones and open full-screen with zoom |
| Case studies | 8 system design + 6 OOD | Same problems, recomputed estimates, fixed code (Python 3.12), "what's different in 2026" sections |
| Practice tools | — | 16 building blocks ("if this, draw that", each with a diagram, its price and a sentence to say) and a design sandbox: build a design from blocks, break it with failures, explain it out loud and check yourself. A free coach for Claude built from the same content: plan, quizzes, drills, mock interviews, progress across devices |
| Labs | — | [16 labs in the browser](https://butyavk.github.io/system-design/labs/): change a setting, start a run, follow what happens and find out why the numbers changed. Tickets sold twice, a stuck Kafka queue, a cache stampede, a retry storm and more. The numbers come from real recorded runs. No installation or account. Each lab also has code to run on your own machine with Python or Docker |
| Links | Many dead | External links checked during the rewrite (October 2026); dead ones replaced or removed |

Running a lab on your own machine? Open **Guided walkthrough** in its panel to run more experiments with explanations in English or Russian. Use **Narration** to listen along.

## Study with Claude

A free system design coach for Claude, built from this course: it plans your preparation, quizzes you,
runs design drills and mock interviews, checks your answers and keeps your progress across sessions
and devices. In Claude Code:

```text
/plugin install system-design-map-coach --marketplace butyavk/system-design
```

In the Claude app: Customize → Plugins → Add marketplace → `butyavk/system-design` → Install. See
[Study with Claude](https://butyavk.github.io/system-design/practice/with-claude/).

Ask Claude to **open the System Design Map trainer** to use the interactive plan, design lab, flashcards and progress screen.

## How to learn

1. **Pick a plan** for the time you have. The [study plan](https://butyavk.github.io/system-design/start/study-plan/)
   turns the site into a checklist:

   | Plan | Time | What it covers |
   |---|---|---|
   | Short | 1–2 weeks | Breadth across the core topics, a few practice questions solved end to end |
   | Medium | 3–6 weeks | Breadth plus some depth, many practice questions |
   | Long | 2–3 months | Every topic, real depth and most of the practice questions |

2. **Follow the [skill map](https://butyavk.github.io/system-design/start/skill-map/).** In its
   overview tree each topic sits to the right of the topics it builds on; **Full screen** opens the
   tree over the whole window. The map shows what you have learned, what is ready to start, what
   you skipped and what to read next. Choose your plan above the map and the topics outside it
   fold into small dots. Select a topic and its card docks at the right of the map, with **Path
   here**: the topics left on the way and roughly how many days they take in each plan.
3. **Mark topics as learned** at the end of each page, which also lists what to read first and
   what the topic leads to. Progress stays in your browser: no account, and your progress is
   never sent anywhere. **Download progress** under the map saves it to a file; **Load progress** brings it to another device.
4. **Practise out loud and on a timer** from the first week. The practice sections have
   8 system design case studies and 6 object-oriented design problems.

## The path

Six stages; each one builds on the previous ones.

| Stage | Sections | When you finish it |
|---|---|---|
| 1. Get oriented | [Start here](https://butyavk.github.io/system-design/start/introduction/), [Numbers & reference](https://butyavk.github.io/system-design/reference/latency-numbers/) | You know the interview format and can size load and storage in a few minutes |
| 2. Fundamentals | [Fundamentals & trade-offs](https://butyavk.github.io/system-design/fundamentals/performance-vs-scalability/) | You can name the trade-off behind a design choice: consistency, availability, latency |
| 3. Building blocks | [Networking & traffic](https://butyavk.github.io/system-design/traffic/dns/), [Databases & storage](https://butyavk.github.io/system-design/data/relational-databases/), [Caching](https://butyavk.github.io/system-design/caching/caching-layers/), [Asynchronism & messaging](https://butyavk.github.io/system-design/async/queues-and-back-pressure/), [Communication & APIs](https://butyavk.github.io/system-design/communication/http/) | You can pick a database, cache, queue and protocol, and say what each one costs |
| 4. Architecture & operations | [Application architecture](https://butyavk.github.io/system-design/architecture/monolith-and-microservices/), [Reliability & security](https://butyavk.github.io/system-design/reliability/rate-limiting/) | You can split a system into services and keep it running: limits, retries, monitoring, security |
| 5. Practice | [System design](https://butyavk.github.io/system-design/practice/url-shortener-pastebin/), [Labs](https://butyavk.github.io/system-design/labs/), [Object-oriented design](https://butyavk.github.io/system-design/ood/hash-map/) | You can run a 45-minute design interview from requirements to bottlenecks |
| 6. Real-world systems | [Papers, company architectures, engineering blogs](https://butyavk.github.io/system-design/real-world/foundational-papers/) | You can back your answers with how real companies built their systems |

## Edit or run locally

Requires Node.js 22.12+. The site is built with [Astro](https://astro.build/) and its
documentation theme [Starlight](https://starlight.astro.build/); `npm run dev` starts a local
copy that reloads as you edit.

```bash
npm install
npm run dev        # http://localhost:4321/system-design/
npm run build      # static site in dist/
npm run preview    # serve the built site, with search, at the same address
```

### Editing the content

Content lives in `src/content/docs/` (English) and `src/content/docs/ru/` (Russian).
Read [CONTENT_GUIDE.md](CONTENT_GUIDE.md) before editing, then run the checks:

```bash
npm run check:content     # MDX syntax, frontmatter, links, EN/RU twins
npm run check:diagrams    # every diagram renders and is at most 800px wide (needs: npx playwright install chromium)
npm run build             # also validates the skill map graph
npm run check:links       # internal links and anchors in dist/
npm run check:external    # every external link; slow and not in CI, since some sites block scripts
npm run flashcards        # re-export the Anki decks after editing src/data/flashcards.ts
npm run coach             # rebuild the Claude coach references and trainer after editing src/data
```

Pushes to `main` run the same checks, then build and deploy to GitHub Pages (`.github/workflows/deploy.yml`).
To publish your own copy, set **Settings → Pages → Source** to **GitHub Actions** and change `site`/`base` in `astro.config.mjs`.

### Studying from a local copy

The published site is the simplest way to study. A local copy is worth it when you:

- **study without internet** (on a plane, on the road): the local copy works offline;
- **edit the material while you learn** (your own examples, notes, fixes): you work in the
  project anyway and see each change at once;
- **want to keep your progress next to the project**: download the progress file from the
  skill map into the `progress/` folder of your clone. Git ignores that folder, because the
  repository is public and a committed file would be visible to everyone. For a history of
  your progress in git, use a separate private repository.

Progress is not written to the project files. Locally it also lives in the browser, under the
address `localhost:4321`, so it is separate from your progress on the published site: move it
with **Download progress** / **Load progress** on the skill map. Keep the port the same: if
4321 is busy, the dev server picks another port, and to the browser that is a different site
with empty progress.

Site search works only in the built copy: run `npm run build`, then `npm run preview`. It opens at the
same address, so it shares the same progress.

## Credits and license

Based on [The System Design Primer](https://github.com/donnemartin/system-design-primer)
© Donne Martin, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
This adaptation restructures, rewrites, translates and updates the material and adds
interactive tools; it is not endorsed by the original author. The adaptation is by
[Ivan Rykov](https://www.linkedin.com/in/rykovia/).

The content of this repository is licensed under [CC BY 4.0](LICENSE).
