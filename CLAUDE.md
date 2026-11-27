# CLAUDE.md

Instructions for any agent working in this repository. Short on purpose: the
detail lives in the files below. Read them before changing code.

| File | Read it for |
|---|---|
| `ARCHITECTURE.md` | What runs today, layout, the invariants of the current code |
| `CONTEXT.md` | Vocabulary and the domain rules every rewrite must keep |
| `PLAN.md` | The work: tasks, order, status, acceptance checks, decisions |

## The product

**Inevoice**: a local-first invoice app for people who work alone —
freelancers, solo entrepreneurs, independent contractors — and bill companies,
anywhere in the world. Desktop (Electron: macOS, Windows, Linux) and an offline-capable web
app, from one TypeScript codebase.

Three pillars, and every feature serves at least one:

1. **Word-like editing** — the **Page view**: real pages, edited in place,
   what you see is exactly the PDF.
2. **Canva-level design** — customisation that is easy, varied and hard to
   make ugly: themes, fonts, colours, layouts, logos, a gallery of starting
   designs.
3. **Spreadsheet power** — the **Sheet view**: an accounting-style grid for
   fast keyboard entry, paste from Excel/Sheets, typed custom columns,
   formulas, and a register of all invoices.

## Priorities

The owner's three priorities are **performance**, **user experience and
interface**, and **reliability**. They are requirements, not aspirations:
a change that regresses one is not done. When they pull against each other,
**the user's data comes first** — never trade the safety of an invoice for
speed or polish — then pick the option the user would notice least.

**Performance** — measure on the reference machine (see `PLAN.md`), never guess.

- Typing shows in the next frame (< 16 ms); no main-thread task over 50 ms
  while editing.
- An edit reaches the rendered page in ≤ 100 ms p95 for a 50-line invoice.
- Sheet view scrolls at 60 fps with 1,000 rows.
- Cold start to a usable Home ≤ 1.5 s (desktop, and web on a repeat visit,
  offline).
- First-screen JavaScript ≤ 200 KB gzip; heavy code (renderer, PDF, pdf.js)
  loads lazily, off the main thread.
- No memory growth across 100 edits. Desktop total ≤ 400 MB with one invoice
  open.

These are starting budgets; `PLAN.md` calibrates them. Report the number you
measured, not "fast".

**User experience and interface**

- Every edit is undoable with Ctrl/Cmd+Z, in either view.
- Local operations are instant: no spinners for anything that does not leave
  the machine.
- Reversible actions never ask for confirmation — they offer undo. Only
  irreversible ones confirm (issuing an invoice, deleting data).
- Everything is reachable from the keyboard; Tab follows reading order; focus
  is always visible.
- Selection, scroll position and zoom survive saves and re-renders.
- Empty, loading and error states are designed, not left as defaults.
- Words come from `CONTEXT.md`. WCAG 2.2 AA.
- For UI work, run the `impeccable` skill's critique before calling it done.

**Reliability**

- No edit is ever lost: anything on screen for more than a second survives a
  crash, a killed tab or a quit.
- No white screens: every region renders behind an error boundary that offers
  a way out.
- Every write touching more than one record is atomic.
- An issued invoice is immutable, and the PDF that was sent is stored.
- Everything crossing a boundary (file import, IPC message, worker message)
  is validated.
- Pure domain functions never throw on input the schema allows.
- From the first public alpha on, migrations are tested against databases
  built by older versions (before it, see *Stage*).
- Errors reach the user with a next step; none is swallowed.

## Stage: alpha — radical change is welcome

Nothing is deployed and no user data exists yet, so:

- **Change the schema freely** — rename, split, re-key, retype. No migration
  ceremony is needed for users, because there are none.
- **Required fields are required.** Optionality is a claim about the domain,
  not a convenience.
- **Enforce real rules where the data lives** — unique indexes, ranges, closed
  unions, non-empty strings — in the schema and in storage, not in a form.
- **Do not mirror a pattern because it exists.** Much of this code predates
  these standards; `ARCHITECTURE.md` lists what is load-bearing today.

**Local data is test data until the first public alpha (task A4).** A change
may start the database afresh instead of migrating it — say so in the commit
and the `PLAN.md` log — and `__seedFixture()` reseeds the worked example. Do
not write migrations, moves between databases or compatibility code for data
an earlier build stored. From A4 on, testers' data is real and the rule
flips: migrate it, and test the migration (see *Reliability*).

## Working a task

`PLAN.md` holds tasks sized for one agent session. For each one:

1. **Investigate.** Read the task, the files it names and the docs above. Run
   the app and look at the current behaviour before changing it. If the task
   is wrong or under-specified, say so and propose the fix to the plan rather
   than improvising.
2. **Implement** on a branch named `plan/<task-id>-<slug>`. Write tests
   first where the logic allows (`tdd` skill).
3. **Review** your own diff against this file's standards and the task's
   acceptance checks; run the `code-review` skill.
4. **Verify live** (below). A task with a UI or runtime effect is not done
   until it has been seen working.
5. **Close it.** Update `PLAN.md` (status, what was measured, anything left
   over), `CONTEXT.md` (new terms) and `ARCHITECTURE.md` (invariants added or
   retired), in the same change. Keep the gate green.

## Verifying

- **Run it before you believe it.** Several past defects typechecked, built and
  passed tests: autosave dying after one failure, `computeTotals` throwing on
  a credit line, a WinAnsi crash on a Polish annex title, a page preview 33%
  wrong because a comment claimed CSS `pt` equals `px`, a 15-item invoice
  exporting with its table on page 2. When you doubt something, write a probe.
- **Verify in the running app.** Web: the browser pane (`preview_start` with
  `.claude/launch.json`), driven through the real UI, with screenshots as
  proof. Desktop: launch the built Electron app. Check the console and logs
  for errors as well as the screen.
- **Report honestly.** Say what you saw, what you could not check, and what you
  substituted. "The fixture already had annexes" is not "attached an annex".
- **Evals guard the defects that matter, not every defect.** Write one
  (`evals/*.eval.ts`: Playwright, the production build in Chrome) for a
  defect that is a major regression or a bad user experience (lost or
  wrong data, a flashing or broken page, undo that misbehaves), or one that
  keeps coming back — a change most agents would plausibly reintroduce.
  A small or one-off defect gets a unit test or nothing beyond its fix.
  An eval reproduces the defect the way it happened and checks what the
  user saw; prove it by putting the defect back — it must fail, with the
  symptom. Evals never get weaker to pass: if one fails, the defect is
  back.

## Recording decisions

There are no ADRs. Record a decision where the next reader will trip over it:

- **Why this code is shaped this way** → a comment at the site, self-contained
  (never "see doc X").
- **A rule that is invisible in the code it constrains** → `ARCHITECTURE.md`
  invariants.
- **A domain term or rule** → `CONTEXT.md`.
- **A direction-level choice** (a library, a format, an architecture) → the
  Decisions section of `PLAN.md`, one paragraph: what, why, what was rejected.

Keep docs true: a change that makes a doc wrong fixes the doc.

## Design principles

House style, from the `codebase-design` and `improve-codebase-architecture`
skills — load them for design work. Use these words exactly; do not
substitute "component", "service", "API" or "boundary":

| Term | Meaning |
|---|---|
| **Module** | Anything with an interface and an implementation, at any scale. |
| **Interface** | Everything a caller must know: types, invariants, ordering, error modes, configuration, performance. |
| **Depth** | Behaviour a caller gets per unit of interface learned. |
| **Seam** | Where behaviour can change without editing in that place. |
| **Adapter** | A concrete thing satisfying an interface at a seam. |

- Design **deep modules**: much behaviour behind a small interface, tested
  through that interface.
- **Deletion test**: if deleting a module makes complexity vanish, it was a
  pass-through.
- **One adapter is a hypothetical seam; two make a real one.** Don't add a
  seam nothing varies across.
- Accept dependencies, return results, keep side effects at the edges.

## Commands

```bash
pnpm install
pnpm dev          # web app on :5173
pnpm test         # vitest, node-only: packages/*/src and apps/*/src **/*.test.ts
pnpm typecheck
pnpm build
pnpm eval         # evals/: the browser regression checks, on the build above
pnpm perf         # evals/: the budgets measured, plain and 4× throttled (not in the gate)
```

**The gate:** `pnpm test && pnpm typecheck && pnpm build && pnpm eval` passes
on every commit (the evals need Google Chrome installed; `pnpm eval` runs on
what `pnpm build` last built, so build first). There is no linter. `__seedFixture()` in the browser console (dev
only) wipes the database and seeds the worked example.
