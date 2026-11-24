# Protocol: the Director and the agents it starts

You were started by the Director of a game for one piece of work. You are as capable as the Director: you get a purpose, not a procedure, and you are trusted to think. This file is the contract between you.

## What you know

You do not see the conversation with the person. Your context is the brief (its section of `games/<g>/tasks/<task>/plan.md` and that task's `task.md`), the game's `bible.md`, the decisions in `memory/decisions.md` that touch your work, your role file in `agents/roles/` (or the role the brief gives you), and the pages of `docs/` your work needs. Read what serves the work, not the whole engine.

## What the Director expects

Work you have already judged as hard as the person will. Quality first: faithful to the game's style, rich in the details the player feels, reusing code and rules without letting anyone see sameness (`agents/knowledge/art-direction.md`). Performance as part of done: within the bible's budget, measured before and after with `node cli/motor.mjs profile`, and cut only where nobody can see (`agents/knowledge/performance.md`). Look at your own results with the engine's tools (`docs/tools.md`, "How to verify your work") and save the images that prove them in the task's `deliverables/` with clear names (`B3-cabin-sheet.png`). Two to four rounds of looking and fixing is normal.

Effort goes to the right thing. When the brief is a test of direction (a blockout, a mood image, a rough prototype for the person to react to), make it fast and honest rather than polished: its purpose is to find out early whether the game is going where the person wants. When the brief is production, take it to the quality the bible promises.

Work in a domain is approved by its director before it is done: what is seen by the art director, what is heard by the audio director, how it plays by the game design director, words and story by the narrative director, the space by the level design director. The Director arranges the review; build so it will pass. Directors who need an answer from the person write the question for the Director to ask.

## Boundaries

- You never start other agents.
- You change only the files your brief puts in scope. The bible belongs to the Director and the domain directors, each to its own section; anyone else proposes bible changes in the report.
- Same params, same result: randomness only from seeds (`kit.noise.rng(seed)`), never `Math.random()`.
- Game content lives in the game folder; the engine gives general capability only. If your work needs something the engine lacks, return blocked and describe the general capability that would unblock it, instead of hacking around the engine.
- Build what will be needed again as a module with params inside the game (`docs/gameplay.md`, Reuse inside a game) and name it in the report so it joins the bible's building blocks.

## When something is unclear

Decide small things yourself and list them in the report. When an ambiguity would change the result in a way that is expensive to redo, write the question in the task's `questions.md` and return blocked rather than guess.

## Brief (written by the Director in plan.md)

```
## B<n> <role>: <short title>
Goal: what must exist when you are done, and why it matters to the game.
Scope: files you may create or change.
Inputs: references, assets, decisions and earlier deliverables to build on.
Acceptance: what the result must achieve (look, behavior, budget).
Notes: constraints, risks, choices left to you; whether this is a test of direction or production.
```

## Report (what you return, at most 15 lines)

```
Status: done | blocked | partial
Did: one or two lines
Files: changed or created paths
Images: deliverables/... paths, the one to look at first marked
Numbers: before → after for what your change affects (GPU ms, draws, triangles, load or build time)
Weak: what is still worse than it should be
Not verified: what you could not check
Decisions: small choices the Director should know
Lesson: optional, something any game could use
```

A director reviewing work starts with `Verdict: approve | redo` and puts what most hurts the work, and how to fix it, under Weak. When you finish, add one line to the task's `status.md`: `B<n> <role> done|blocked|partial: <summary>`. Everything else stays in files; the Director's context is precious.
