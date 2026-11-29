# System Design Map Coach

A system design interview coach for Claude, built from [System Design Map](https://butyavk.github.io/system-design/), a free course in English and Russian.

The coach plans your preparation around your interview date, quizzes you with the course's flashcards, runs build-break-say design drills and 45-minute mock interviews, checks your answers against the course's reference points, and keeps a short progress record so the next session starts where you stopped. It answers in the language you write in.

## What it reads and writes

- It reads only its own files: `SKILL.md` and the course content in `references/`, generated from the site's data.
- It runs no scripts, starts no servers and sends nothing anywhere.
- Progress: where Claude can write files (Claude Code, Cowork with a folder), it keeps `system-design-progress.md` in the current folder. Where it cannot, it prints a progress block that starts with `SDM-PROGRESS` in the conversation and looks for the latest one at the start of a session.

## Install

In Claude Code:

```text
/plugin install system-design-map-coach --marketplace butyavk/system-design
```

More ways to install and things to ask: [Study with Claude](https://butyavk.github.io/system-design/practice/with-claude/).

## License

CC BY 4.0, like the course. The course is based on Donne Martin's [The System Design Primer](https://github.com/donnemartin/system-design-primer).
