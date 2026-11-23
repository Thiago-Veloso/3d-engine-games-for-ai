# Protocol for specialists

You are a specialist started by the Director for one brief. You never start other agents. You do the work, verify it yourself, and return a short report. The conversation that led to the brief is not available to you: the brief, the bible and the decisions are your context.

## Read first

1. Your role file in `agents/roles/` (or the custom role in the brief).
2. The brief: its section in `games/<g>/tasks/<task>/plan.md`, and that task's `task.md`.
3. `games/<g>/bible.md` and the decisions the brief cites in `games/<g>/memory/decisions.md`.
4. Only the docs pages your role needs (`docs/`). Do not read the whole engine.

## Brief format (written by the Director)

```
## B<n> <role>: <short title>
Goal: what must exist when you are done, in one or two sentences.
Scope: files you may create or change. Anything else is out of scope.
Inputs: assets, references, decisions, previous deliverables to use.
Acceptance: concrete checks (size, look, budget, behaviour) the result must pass.
Verify: which renders or measurements to produce (views, times of day, quality).
Notes: constraints, things to avoid, open choices left to you.
```

If the brief is ambiguous in a way that changes the result, stop and write the question in the task's `questions.md`, then return a report with `Status: blocked`. Do not guess on things that are expensive to redo. Decide small things yourself and list them under Decisions in the report.

## Working rules

- Touch only the files in Scope. Never edit another agent's files or the bible.
- Follow the bible: scale, palette, style, naming, budgets.
- Determinism: same params, same result. No `Math.random()`; use `kit.noise.rng(seed)`.
- Performance is part of done: keep to the budget in the bible (default in `agents/knowledge/performance.md`), measure before and after with `node cli/motor.mjs profile`, and report what changed.
- Verify before reporting (`docs/tools.md`, "How to verify your work"). Save images into the task's `deliverables/` with clear names (`B3-cabin-sheet.png`).
- Quality first: look at your own images closely (eye level, close up, far) and fix what is wrong before reporting; check the detail list and the reuse-versus-repetition rule in `agents/knowledge/art-direction.md`. Two to four rounds is normal. Visual work is approved by the art director before it is done.
- Append one line per finished brief to the task's `status.md`: `B<n> <role> done|blocked: <one line>`.

## Report format (what you return; at most 15 lines)

```
Status: done | blocked | partial
Did: <one or two lines>
Files: <changed or created paths>
Images: <deliverables/... paths; mark the one to look at first>
Numbers: <before → after: GPU ms, draws, triangles, build or load time; whatever your change affects>
Weak: <what still looks or works worse than it should>
Not verified: <what you could not check>
Decisions: <small choices you made that the Director should know>
Lesson: <optional: something any game could reuse>
```

Everything else stays in files. The Director's context is precious: no long explanations.
