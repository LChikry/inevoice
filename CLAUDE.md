# CLAUDE.md

Guidance for any agent working in this repository. Read this before `README.md`
(architecture and invariants), `CONTEXT.md` (domain vocabulary) and
`docs/adr/` (decisions not to re-litigate).

## Project status — this changes how you should work

**This project is not deployed and is not yet in serious use.** There is no
remote, no release, no user whose data you can break, and no schema you have to
stay compatible with.

Act accordingly:

- **Change the database schema freely.** Add fields, delete fields, rename
  fields, split tables, change keys, change types. No migration ceremony is
  required. If a clean design needs a different shape, take the different
  shape.
- **Make fields non-optional wherever the domain says they must exist.** Prefer
  a required field over an optional one that every code path has to defend
  against. Optionality is a claim about the domain, not a convenience.
- **Add constraints.** Unique indexes, value ranges, closed unions, non-empty
  strings — anywhere the data model has a real rule, enforce it at the schema
  and at the storage layer rather than in a form handler.
- **Breaking changes are welcome.** Explicitly and enthusiastically. A breaking
  change that produces a better design, a better schema, or better performance
  is the right call, every time, without asking whether old data survives.
  Backward compatibility is *not* a design constraint here.
- **Aim for the highest standard you can reach.** Do not mirror an existing
  pattern because it is there — a substantial part of this codebase predates
  its current standards. `README.md` records which patterns are load-bearing;
  everything else is fair game.

The one thing this freedom does **not** license: silently discarding the
developer's local data mid-session. Wiping a database is fine when it is the
point (`__seedFixture()` does exactly that); it is not fine as a side effect of
something else.

## Design principles

Follow the principles in these two skills. They are the house style, not
suggestions:

- `~/.claude/skills/codebase-design` — designing deep modules
- `~/.claude/skills/improve-codebase-architecture` — finding deepening
  opportunities

The essentials, so you can apply them without loading the skills:

**Use this vocabulary exactly.** Do not substitute "component", "service",
"API", or "boundary".

| Term | Meaning |
|---|---|
| **Module** | Anything with an interface and an implementation — a function, a class, a package, a tier-spanning slice. Scale-agnostic. |
| **Interface** | Everything a caller must know to use the module correctly: the type signature, but *also* invariants, ordering constraints, error modes, required configuration, performance characteristics. |
| **Implementation** | What is inside the module. |
| **Depth** | Leverage at the interface: how much behaviour a caller or a test can exercise per unit of interface it has to learn. |
| **Seam** | A place where behaviour can be altered without editing in that place — the *location* where a module's interface lives. |
| **Adapter** | A concrete thing satisfying an interface at a seam. A role, not a substance. |
| **Leverage** | What callers get from depth: more capability per unit of interface learned. |
| **Locality** | What maintainers get from depth: change, bugs and verification concentrate in one place. |

**Design deep modules**: a lot of behaviour behind a small interface, placed at
a clean seam, testable through that interface. When designing an interface, ask:
can I reduce the number of methods? Can I simplify the parameters? Can I hide
more complexity inside?

**The four tests:**

1. **The deletion test.** Imagine deleting the module. If complexity vanishes,
   it was a pass-through. If complexity reappears across N callers, it earned
   its keep.
2. **The interface is the test surface.** Callers and tests cross the same
   seam. If you want to test *past* the interface, the module is the wrong
   shape.
3. **One adapter means a hypothetical seam; two means a real one.** Do not
   introduce a seam unless something actually varies across it.
4. **Depth is a property of the interface, not the implementation.** A deep
   module may be internally composed of small swappable parts — they just are
   not part of its interface.

**Design for testability**: accept dependencies rather than creating them;
return results rather than producing side effects; keep the surface small.

**Watch for these smells** (Fowler, _Refactoring_ ch. 3), as judgement calls
rather than hard rules: Mysterious Name, Duplicated Code, Feature Envy, Data
Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent
Change, Speculative Generality, Message Chains, Middle Man, Refused Bequest.

## Working agreements

- **Run it before you believe it.** Several defects in this codebase's history
  were invisible to the type checker *and* to code reading, and typechecked and
  built cleanly: autosave dying permanently after one failure, `computeTotals`
  throwing on a credit line, a WinAnsi encoding crash on a Polish annex title,
  rotated-page band placement, and a pagination preview that was wrong by 33%
  because a comment claimed CSS `pt` equalled CSS `px`. When you doubt
  something, write the probe.
- **Report verification honestly.** If you substituted an observation for an
  interaction, say so. "Checked the fixture already had annexes" is not
  "attached an annex".
- **Keep every commit green**: `pnpm test && pnpm typecheck && pnpm build`.
  There is no linter in this repo; those three are the whole gate.
- **Record decisions that a future reader would otherwise re-litigate** as an
  ADR in `docs/adr/`. Update `CONTEXT.md` when you name a new domain concept.

## Commands

```bash
pnpm install
pnpm dev          # Vite dev server on :5173
pnpm test         # vitest, node-only: packages/*/src and apps/*/src **/*.test.ts
pnpm typecheck
pnpm build
```

In development, `__seedFixture()` in the browser console wipes the database and
seeds a worked example. It is excluded from production builds.
