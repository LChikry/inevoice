import {
  ADDABLE_BLOCKS,
  addBlock,
  addSection,
  blockLabel,
  canHide,
  canRemove,
  missingRequired,
  moveBlock,
  moveSection,
  removeBlock,
  removeSection,
  sectionLabel,
  snapSplit,
  SPLIT_DETENTS,
  SPLIT_RANGE,
  splitOf,
  stepBlock,
  THREE_SPLITS,
  withColumnCount,
  withHidden,
  withSplit,
  type Band,
  type Block,
  type BlockAt,
  type Design,
  type ItemColumn,
  type Section,
  type TextStyle,
} from "@inevoice/document";
import type { PathStep } from "@inevoice/engine";
import { useEffect, useId, useRef, useState, type DragEvent, type LiHTMLAttributes, type ReactNode, type RefObject } from "react";
import { ptToMm } from "./designUnits";
import { ImageChooser, useImagePicker } from "./images";

/**
 * The layout editor (DS2): the page as sections — rows of one to three
 * columns of blocks — reordered, shown or hidden, split and styled. Every
 * control is one `editDesign` command, so it shows on the page at once and
 * Ctrl/Cmd+Z takes it back; a move or a toggle is one undo step, a slider
 * dragged is one. Every drag has buttons beside it for the keyboard. The
 * operations themselves are `@inevoice/document`'s (`layout.ts`), tested
 * without a browser.
 */

type SetFn = (path: PathStep[], value: unknown) => void;

/**
 * The business's images, for the logo and signature blocks (DS3): they are
 * the business's, so choosing one sets it for every design. Absent when the
 * document's business is not at hand.
 */
export interface BusinessImages {
  logo: string | undefined;
  signature: string | undefined;
  set: (which: "logo" | "signature", hash: string | undefined) => void;
}

/** What a block's options need beyond the block: where it is, and how to change the rest. */
interface BlockContext {
  path: PathStep[];
  set: SetFn;
  sections: Section[];
  setSections: (next: Section[], message: string) => void;
  at: BlockAt;
  name: string;
  business: BusinessImages | undefined;
  /** After a removal, focus goes to the section's "Add" menu. */
  afterRemove: () => void;
}

/** Where a block sits as an edit path: its section by id, then by place. */
const blockPath = (at: BlockAt): PathStep[] => ["sections", { id: at.section }, "columns", at.column, "blocks", at.index];

/** The first block of `kind` and where it is. */
function find<K extends Block["kind"]>(design: Design, kind: K): { block: Extract<Block, { kind: K }>; at: BlockAt } | undefined {
  for (const s of design.sections) {
    for (const [ci, c] of s.columns.entries()) {
      const bi = c.blocks.findIndex((b) => b.kind === kind);
      if (bi >= 0) return { block: c.blocks[bi] as Extract<Block, { kind: K }>, at: { section: s.id, column: ci, index: bi } };
    }
  }
  return undefined;
}

// ── the lines table and the totals ──────────────────────────────────────────

/** The columns a lines table may print, in the order it prints them. */
const ITEM_COLUMNS: ReadonlyArray<{ key: ItemColumn; name: string }> = [
  { key: "qty", name: "Quantity" },
  { key: "unit", name: "Unit" },
  { key: "unitPrice", name: "Unit price" },
  { key: "tax", name: "Tax" },
  { key: "custom:*", name: "Custom columns" },
];
const ORDER: readonly ItemColumn[] = ["item", "qty", "unit", "unitPrice", "tax", "custom:*", "amount"];

const BANDS: ReadonlyArray<{ value: Band; name: string }> = [
  { value: "none", name: "Plain" },
  { value: "shaded", name: "Shaded" },
  { value: "accent", name: "Accent" },
];

export function TableOptions({ design, set, name }: { design: Design; set: SetFn; name: string }) {
  const items = find(design, "items");
  const totals = find(design, "totals");
  if (!items || !totals) return null;
  const at = blockPath(items.at);
  const due = blockPath(totals.at);
  const shown = new Set<string>(items.block.columns);
  const toggle = (key: ItemColumn, on: boolean) => {
    const next = ORDER.filter((k) => (k === key ? on : shown.has(k)));
    set([...at, "columns"], next);
  };
  return (
    <>
      <Choice
        label="Header"
        name={`${name}-header`}
        value={items.block.header}
        options={BANDS}
        onChange={(v) => set([...at, "header"], v)}
      />
      <Choice
        label="Rows"
        name={`${name}-rows`}
        value={items.block.rows}
        options={[
          { value: "lines", name: "Lines" },
          { value: "banded", name: "Banded" },
        ]}
        onChange={(v) => set([...at, "rows"], v)}
      />
      <div className="check-grid" role="group" aria-label="Columns of the lines table">
        {ITEM_COLUMNS.map((c) => (
          <label key={c.key} className="check">
            <input type="checkbox" checked={shown.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
            {c.name}
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={items.block.descriptions} onChange={(e) => set([...at, "descriptions"], e.target.checked)} />
          Descriptions
        </label>
      </div>
      <Choice
        label="Amount due"
        name={`${name}-due`}
        value={totals.block.due}
        options={[
          { value: "none", name: "Under a rule" },
          { value: "shaded", name: "Shaded" },
          { value: "accent", name: "Accent" },
        ]}
        onChange={(v) => set([...due, "due"], v)}
      />
      <Choice
        label="Totals"
        name={`${name}-totals-align`}
        value={totals.block.align}
        options={[
          { value: "left", name: "Left" },
          { value: "right", name: "Right" },
        ]}
        onChange={(v) => set([...due, "align"], v)}
      />
    </>
  );
}

// ── the sections ────────────────────────────────────────────────────────────

/** A key for a block that follows it when it moves: its kind (and party), and which of those it is. */
function blockKeys(design: Design): Map<Block, string> {
  const seen = new Map<string, number>();
  const keys = new Map<Block, string>();
  for (const s of design.sections) for (const c of s.columns) for (const b of c.blocks) {
    const sig = b.kind === "party" ? `party-${b.party}` : b.kind;
    const n = seen.get(sig) ?? 0;
    seen.set(sig, n + 1);
    keys.set(b, `${sig}-${n}`);
  }
  return keys;
}

/** Why some blocks have no "Hide": said aloud when that button is pressed. */
const REQUIRED_WORDS = "An invoice always shows its title, number, both parties, lines and totals";

type Dragged = { type: "section"; id: string } | { type: "block"; at: BlockAt };

/**
 * The button to focus once a move has landed: a block that changes column
 * is a new element, and a button that moved its row to an end is disabled,
 * so focus would drop to the page — it goes to the same button of the row
 * moved, or to the row's name when that button can no longer act.
 */
type FocusAfter = RefObject<{ key: string; action: string; where: string } | undefined>;

/** `where`: the row's place now; the focus waits until it is the place moved to (the engine's echo). */
function useFocusAfter(focusAfter: FocusAfter, key: string, where: string, root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const want = focusAfter.current;
    if (!want || want.key !== key || want.where !== where || !root.current) return;
    focusAfter.current = undefined;
    const head = root.current.querySelector(":scope > .ls-head");
    const button = head?.querySelector<HTMLButtonElement>(`[data-action="${want.action}"]:not(:disabled)`) ?? head?.querySelector<HTMLElement>(".ls-name");
    button?.focus();
  });
}

export function LayoutEditor({
  design,
  set,
  contentWidth,
  newId,
  business,
}: {
  design: Design;
  set: SetFn;
  contentWidth: number;
  newId: () => string;
  business?: BusinessImages | undefined;
}) {
  const sections = design.sections;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggleOpen = (id: string, on: boolean) =>
    setOpen((o) => {
      const next = new Set(o);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const [said, say] = useState("");
  const dragged = useRef<Dragged | undefined>(undefined);
  const focusAfter = useRef<{ key: string; action: string; where: string } | undefined>(undefined);
  const [over, setOver] = useState<string | undefined>();
  const keys = blockKeys(design);

  const setSections = (next: Section[], message: string) => {
    set(["sections"], next);
    say(message);
  };
  const moveTo = (id: string, to: number) => {
    const from = sections.findIndex((s) => s.id === id);
    if (to < 0 || to >= sections.length || to === from) return;
    setSections(moveSection(sections, id, to), `${sectionLabel(sections[from]!)}: section ${to + 1} of ${sections.length}`);
  };
  const moveBlockTo = (from: BlockAt, to: BlockAt) => {
    const block = sections.find((s) => s.id === from.section)?.columns[from.column]?.blocks[from.index];
    if (!block) return;
    const next = moveBlock(sections, from, to);
    const target = next.find((s) => s.id === to.section)!;
    // The block stays in view, and focus with it: its new section opens.
    toggleOpen(to.section, true);
    setSections(next, `${blockLabel(block)}: in ${sectionLabel(target)}, column ${to.column + 1}`);
  };

  const dropSection = (e: DragEvent, id: string) => {
    const d = dragged.current;
    setOver(undefined);
    if (d?.type !== "section") return;
    e.preventDefault();
    const to = sections.findIndex((s) => s.id === id);
    moveTo(d.id, to);
  };
  const dropBlock = (e: DragEvent, to: BlockAt) => {
    const d = dragged.current;
    setOver(undefined);
    if (d?.type !== "block") return;
    e.preventDefault();
    e.stopPropagation();
    moveBlockTo(d.at, to);
  };

  return (
    <>
      <ol className="ls-sections">
        {sections.map((s, i) => {
          const isOpen = open.has(s.id);
          const hideable = s.hidden || canHide(sections, { section: s.id });
          const label = sectionLabel(s);
          return (
            <SectionItem
              key={s.id}
              id={s.id}
              place={i}
              focusAfter={focusAfter}
              className={`ls-section${s.hidden ? " is-hidden" : ""}${over === `s:${s.id}` ? " is-over" : ""}`}
              onDragOver={(e) => {
                if (dragged.current?.type !== "section") return;
                e.preventDefault();
                setOver(`s:${s.id}`);
              }}
              onDragLeave={() => setOver((o) => (o === `s:${s.id}` ? undefined : o))}
              onDrop={(e) => dropSection(e, s.id)}
            >
              <div className="ls-head">
                <span
                  className="ls-grip"
                  draggable
                  title="Drag to move; or use the arrows"
                  aria-hidden="true"
                  onDragStart={(e) => {
                    dragged.current = { type: "section", id: s.id };
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", label);
                  }}
                  onDragEnd={() => {
                    dragged.current = undefined;
                    setOver(undefined);
                  }}
                >
                  <Grip />
                </span>
                <button
                  type="button"
                  className="ls-name"
                  aria-expanded={isOpen}
                  aria-controls={`ls-${s.id}`}
                  onClick={() => toggleOpen(s.id, !isOpen)}
                >
                  <Chevron open={isOpen} />
                  <span className="ls-label">{label}</span>
                </button>
                <IconButton
                  label={`Move ${label} up`}
                  action="up"
                  disabled={i === 0}
                  onClick={() => {
                    focusAfter.current = { key: `section:${s.id}`, action: "up", where: String(i - 1) };
                    moveTo(s.id, i - 1);
                  }}
                >
                  <Arrow dir="up" />
                </IconButton>
                <IconButton
                  label={`Move ${label} down`}
                  action="down"
                  disabled={i === sections.length - 1}
                  onClick={() => {
                    focusAfter.current = { key: `section:${s.id}`, action: "down", where: String(i + 1) };
                    moveTo(s.id, i + 1);
                  }}
                >
                  <Arrow dir="down" />
                </IconButton>
                <IconButton
                  label={s.hidden ? `Show ${label}` : `Hide ${label}`}
                  pressed={!s.hidden}
                  locked={!hideable}
                  title={hideable ? undefined : REQUIRED_WORDS}
                  onClick={() =>
                    hideable ? setSections(withHidden(sections, { section: s.id }, !s.hidden), s.hidden ? `${label}: shown` : `${label}: hidden`) : say(REQUIRED_WORDS)
                  }
                >
                  <Eye off={s.hidden === true} />
                </IconButton>
              </div>
              {isOpen ? (
                <div className="ls-body" id={`ls-${s.id}`}>
                  <SectionEditor
                    section={s}
                    sections={sections}
                    set={set}
                    setSections={setSections}
                    contentWidth={contentWidth}
                    keys={keys}
                    over={over}
                    setOver={setOver}
                    dragged={dragged}
                    dropBlock={dropBlock}
                    moveBlockTo={moveBlockTo}
                    focusAfter={focusAfter}
                    say={say}
                    business={business}
                    keysOf={(next) => blockKeys({ ...design, sections: next })}
                  />
                </div>
              ) : null}
            </SectionItem>
          );
        })}
      </ol>
      <button
        type="button"
        className="btn btn-small ls-add"
        onClick={() => {
          const id = newId();
          setSections(addSection(sections, id), "A new, empty section at the end: move blocks into it");
          toggleOpen(id, true);
        }}
      >
        Add a section
      </button>
      <p className="visually-hidden" role="status" aria-live="polite">
        {said}
      </p>
    </>
  );
}

function SectionItem({
  id,
  place,
  focusAfter,
  children,
  ...rest
}: { id: string; place: number; focusAfter: FocusAfter; children: ReactNode } & Omit<LiHTMLAttributes<HTMLLIElement>, "id">) {
  const root = useRef<HTMLLIElement>(null);
  useFocusAfter(focusAfter, `section:${id}`, String(place), root);
  return (
    <li ref={root} {...rest}>
      {children}
    </li>
  );
}

function SectionEditor({
  section: s,
  sections,
  set,
  setSections,
  contentWidth,
  keys,
  over,
  setOver,
  dragged,
  dropBlock,
  moveBlockTo,
  focusAfter,
  say,
  business,
  keysOf,
}: {
  section: Section;
  sections: Section[];
  set: SetFn;
  setSections: (next: Section[], message: string) => void;
  contentWidth: number;
  keys: Map<Block, string>;
  over: string | undefined;
  setOver: (o: string | undefined) => void;
  dragged: { current: Dragged | undefined };
  dropBlock: (e: DragEvent, to: BlockAt) => void;
  moveBlockTo: (from: BlockAt, to: BlockAt) => void;
  focusAfter: FocusAfter;
  say: (message: string) => void;
  business: BusinessImages | undefined;
  keysOf: (sections: Section[]) => Map<Block, string>;
}) {
  const base: PathStep[] = ["sections", { id: s.id }];
  const addMenu = useRef<HTMLSelectElement>(null);
  const [adding, setAdding] = useState<string>(ADDABLE_BLOCKS[0]!.id);
  /** A new block at the end of the first column, its row open and focused. A picture asks for its file first. */
  const add = (id: string, asset?: string) => {
    const kind = ADDABLE_BLOCKS.find((a) => a.id === id);
    if (!kind) return;
    if (id === "picture" && !asset) return picker.pick();
    const block = kind.block(asset);
    const next = addBlock(sections, { section: s.id, column: 0 }, block);
    const at = { section: s.id, column: 0, index: s.columns[0]!.blocks.length };
    focusAfter.current = { key: keysOf(next).get(block) ?? "", action: "open", where: JSON.stringify(at) };
    setSections(next, `${blockLabel(block)} added at the end of this section: its settings are open`);
  };
  const picker = useImagePicker((hash) => add("picture", hash));
  const n = s.columns.length;
  const name = useId();
  const replace = (next: Section, message: string) => setSections(sections.map((x) => (x.id === s.id ? next : x)), message);
  const empty = s.columns.every((c) => c.blocks.length === 0);
  return (
    <>
      <Choice
        label="Columns"
        name={`${name}-cols`}
        value={String(n)}
        options={[
          { value: "1", name: "One" },
          { value: "2", name: "Two" },
          { value: "3", name: "Three" },
        ]}
        onChange={(v) => replace(withColumnCount(s, Number(v) as 1 | 2 | 3), `${v} columns`)}
      />
      {n === 2 ? <Split section={s} contentWidth={contentWidth} onChange={(pct) => set([...base, "columns"], withSplit(s, pct).columns)} /> : null}
      {n === 3 ? (
        <Choice
          label="Widths"
          name={`${name}-widths`}
          value={THREE_SPLITS.find((p) => p.widths.every((w, i) => s.columns[i]!.width === w))?.id ?? ""}
          options={THREE_SPLITS.map((p) => ({ value: p.id, name: p.name }))}
          onChange={(id) => {
            const widths = THREE_SPLITS.find((p) => p.id === id)!.widths;
            set([...base, "columns"], s.columns.map((c, i) => ({ ...c, width: widths[i]! })));
          }}
        />
      ) : null}

      <div className={`ls-columns ls-columns-${n}`}>
        {s.columns.map((c, ci) => (
          <div
            key={ci}
            className={`ls-column${over === `c:${s.id}:${ci}` ? " is-over" : ""}`}
            role="group"
            aria-label={n > 1 ? `Column ${ci + 1}` : "Blocks"}
            onDragOver={(e) => {
              if (dragged.current?.type !== "block") return;
              e.preventDefault();
              e.stopPropagation();
              setOver(`c:${s.id}:${ci}`);
            }}
            onDrop={(e) => dropBlock(e, { section: s.id, column: ci, index: c.blocks.length })}
          >
            {n > 1 ? <span className="ls-column-name">Column {ci + 1}</span> : null}
            {c.blocks.length === 0 ? <span className="ls-empty">Drop a block here, or move one in with the arrows</span> : null}
            {c.blocks.map((b, bi) => {
              const at = { section: s.id, column: ci, index: bi };
              return (
                <BlockRow
                  key={keys.get(b) ?? `${ci}-${bi}`}
                  rowKey={keys.get(b) ?? `${ci}-${bi}`}
                  focusAfter={focusAfter}
                  say={say}
                  block={b}
                  at={at}
                  sections={sections}
                  set={set}
                  setSections={setSections}
                  business={business}
                  afterRemove={() => requestAnimationFrame(() => addMenu.current?.focus())}
                  columns={n}
                  isOver={over === `b:${s.id}:${ci}:${bi}`}
                  onDragStart={() => (dragged.current = { type: "block", at })}
                  onDragEnd={() => {
                    dragged.current = undefined;
                    setOver(undefined);
                  }}
                  onDragOver={(e) => {
                    if (dragged.current?.type !== "block") return;
                    e.preventDefault();
                    e.stopPropagation();
                    setOver(`b:${s.id}:${ci}:${bi}`);
                  }}
                  onDrop={(e) => dropBlock(e, at)}
                  onStep={(dir) => {
                    const to = stepBlock(sections, at, dir);
                    if (!to) return;
                    // Where it lands once moved: `to.index` counts the column before the move.
                    const landed = { ...to, index: to.section === at.section && to.column === at.column && to.index > at.index ? to.index - 1 : to.index };
                    focusAfter.current = { key: keys.get(b) ?? "", action: dir, where: JSON.stringify(landed) };
                    moveBlockTo(at, to);
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>

      {/* A choice, then a button: a select that acted on change would add a block per arrow key (Windows, Linux). */}
      <div className="ls-add-block">
        <label className="field">
          <span>Add to this section</span>
          <select ref={addMenu} value={adding} onChange={(e) => setAdding(e.target.value)}>
            {ADDABLE_BLOCKS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id === "picture" ? "Picture (choose a file)" : a.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-small" disabled={picker.busy} onClick={() => add(adding)}>
          {picker.busy ? "Adding…" : "Add"}
        </button>
      </div>
      {picker.input}
      {picker.problem ? (
        <p className="side-problem" role="alert">
          {picker.problem}
        </p>
      ) : null}

      <label className="field">
        <span>Space above: {ptToMm(s.space)} mm</span>
        <input type="range" min={0} max={80} step={2} value={s.space} onChange={(e) => set([...base, "space"], Number(e.target.value))} />
      </label>
      <Choice
        label="Line above"
        name={`${name}-divider`}
        value={s.divider}
        options={[
          { value: "none", name: "None" },
          { value: "rule", name: "Hairline" },
          { value: "accent", name: "Accent" },
        ]}
        onChange={(v) =>
          // A line with no room under it sits on the text: it starts with some.
          v !== "none" && s.padding < 8 ? replace({ ...s, divider: v, padding: 12 }, `${sectionLabel(s)}: a line above`) : set([...base, "divider"], v)
        }
      />
      {s.shaded || s.divider !== "none" ? (
        <label className="field">
          <span>{s.shaded ? "Inside" : "Below the line"}: {ptToMm(s.padding)} mm</span>
          <input type="range" min={0} max={40} step={2} value={s.padding} onChange={(e) => set([...base, "padding"], Number(e.target.value))} />
        </label>
      ) : null}
      <div className="check-grid">
        <label className="check">
          <input
            type="checkbox"
            checked={s.shaded}
            onChange={(e) =>
              // Shading with no room inside puts text on the shade's edge: it starts with some.
              e.target.checked && s.padding < 8
                ? replace({ ...s, shaded: true, padding: 12 }, `${sectionLabel(s)}: shaded`)
                : set([...base, "shaded"], e.target.checked)
            }
          />
          Shaded
        </label>
        <label className="check">
          <input type="checkbox" checked={s.keepTogether} onChange={(e) => set([...base, "keepTogether"], e.target.checked)} />
          Keep on one page
        </label>
        <label className="check">
          <input type="checkbox" checked={s.push} onChange={(e) => set([...base, "push"], e.target.checked)} />
          At the page's foot
        </label>
      </div>
      {empty && sections.length > 1 ? (
        <button type="button" className="btn btn-small" onClick={() => setSections(removeSection(sections, s.id), "Section removed")}>
          Remove this empty section
        </button>
      ) : null}
    </>
  );
}

/** Two columns' split: a slider that snaps to even fractions, its detents marked under it. */
function Split({ section, contentWidth, onChange }: { section: Section; contentWidth: number; onChange: (pct: number) => void }) {
  const list = useId();
  // A width in points (a starter's fixed column) is shown as its share of the page's text width.
  const pct =
    splitOf(section) ??
    (() => {
      const [a, b] = section.columns.map((c) => c.width);
      if (typeof b === "number") return Math.round((1 - b / contentWidth) * 100);
      if (typeof a === "number") return Math.round((a / contentWidth) * 100);
      return 50;
    })();
  const left = Math.max(SPLIT_RANGE.min, Math.min(SPLIT_RANGE.max, pct));
  return (
    <label className="field">
      <span>
        Split: {left} / {100 - left}
      </span>
      <input
        type="range"
        min={SPLIT_RANGE.min}
        max={SPLIT_RANGE.max}
        step={1}
        list={list}
        value={left}
        aria-valuetext={`${left} percent left, ${100 - left} percent right`}
        onChange={(e) => {
          const next = snapSplit(Number(e.target.value));
          if (next !== splitOf(section)) onChange(next);
        }}
      />
      <datalist id={list}>
        {SPLIT_DETENTS.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>
    </label>
  );
}

const ALIGNS = [
  { value: "left", name: "Left" },
  { value: "center", name: "Centre" },
  { value: "right", name: "Right" },
] as const;

function BlockRow({
  rowKey,
  focusAfter,
  say,
  block,
  at,
  sections,
  set,
  setSections,
  business,
  afterRemove,
  columns,
  isOver,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onStep,
}: {
  block: Block;
  at: BlockAt;
  sections: Section[];
  set: SetFn;
  setSections: (next: Section[], message: string) => void;
  business: BusinessImages | undefined;
  afterRemove: () => void;
  columns: number;
  isOver: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
  onStep: (dir: "up" | "down" | "left" | "right") => void;
  rowKey: string;
  focusAfter: FocusAfter;
  say: (message: string) => void;
}) {
  // A block just added opens with its settings (and takes the focus, below).
  const [open, setOpen] = useState(() => focusAfter.current?.key === rowKey && focusAfter.current.action === "open");
  const root = useRef<HTMLDivElement>(null);
  useFocusAfter(focusAfter, rowKey, JSON.stringify(at), root);
  const label = blockLabel(block);
  const path = blockPath(at);
  const hidden = block.hidden === true;
  const hideable = hidden || canHide(sections, at);
  const can = (dir: "up" | "down" | "left" | "right") => stepBlock(sections, at, dir) !== undefined;
  const name = useId();
  const options = blockOptions(block, { path, set, sections, setSections, at, name, business, afterRemove });
  return (
    <div ref={root} className={`ls-block${hidden ? " is-hidden" : ""}${isOver ? " is-over" : ""}`} onDragOver={onDragOver} onDrop={onDrop}>
      <div className="ls-head">
        <span
          className="ls-grip"
          draggable
          title="Drag to move; or use the arrows"
          aria-hidden="true"
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", label);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
        >
          <Grip />
        </span>
        {options ? (
          <button type="button" className="ls-name" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Chevron open={open} />
            <span className="ls-label">{label}</span>
          </button>
        ) : (
          <span className="ls-name ls-name-plain">
            <span className="ls-label">{label}</span>
          </span>
        )}
        {columns > 1 ? (
          <IconButton label={`Move ${label} to the column on the left`} action="left" disabled={!can("left")} onClick={() => onStep("left")}>
            <Arrow dir="left" />
          </IconButton>
        ) : null}
        <IconButton label={`Move ${label} up`} action="up" disabled={!can("up")} onClick={() => onStep("up")}>
          <Arrow dir="up" />
        </IconButton>
        <IconButton label={`Move ${label} down`} action="down" disabled={!can("down")} onClick={() => onStep("down")}>
          <Arrow dir="down" />
        </IconButton>
        {columns > 1 ? (
          <IconButton label={`Move ${label} to the column on the right`} action="right" disabled={!can("right")} onClick={() => onStep("right")}>
            <Arrow dir="right" />
          </IconButton>
        ) : null}
        <IconButton
          label={hidden ? `Show ${label}` : `Hide ${label}`}
          pressed={!hidden}
          locked={!hideable}
          title={hideable ? undefined : REQUIRED_WORDS}
          onClick={() => (hideable ? setSections(withHidden(sections, at, !hidden), hidden ? `${label}: shown` : `${label}: hidden`) : say(REQUIRED_WORDS))}
        >
          <Eye off={hidden} />
        </IconButton>
      </div>
      {open && options ? <div className="ls-options">{options}</div> : null}
    </div>
  );
}

/** A block's own settings, or null when it has none. */
function blockOptions(block: Block, ctx: BlockContext): ReactNode {
  const { path, set, sections, at, name } = ctx;
  const align = "align" in block || block.kind === "title" || block.kind === "text" || block.kind === "meta" || block.kind === "image" || block.kind === "qr" ? (
    <Choice
      label="Alignment"
      name={`${name}-align`}
      value={("align" in block && block.align) || (block.kind === "meta" ? "right" : "left")}
      options={ALIGNS}
      onChange={(v) => set([...path, "align"], v)}
    />
  ) : null;
  const style = "style" in block || block.kind === "title" || block.kind === "thankYou" || block.kind === "party" || block.kind === "meta" ? (
    <StyleFields style={("style" in block ? block.style : undefined) ?? {}} onChange={(st) => set([...path, "style"], st)} />
  ) : null;
  switch (block.kind) {
    case "title":
      return (
        <>
          {align}
          {style}
        </>
      );
    case "meta": {
      const rows = [
        { key: "number", name: "Number" },
        { key: "issueDate", name: "Issue date" },
        { key: "dueDate", name: "Due date" },
        { key: "terms", name: "Terms" },
      ] as const;
      return (
        <>
          <Choice
            label="Layout"
            name={`${name}-layout`}
            value={block.layout}
            options={[
              { value: "table", name: "Table" },
              { value: "stacked", name: "Stacked" },
              { value: "values", name: "Values" },
            ]}
            onChange={(v) => set([...path, "layout"], v)}
          />
          <div className="check-grid" role="group" aria-label="What it shows">
            {rows.map((r) => {
              const on = block.rows.includes(r.key);
              const next = (["number", "issueDate", "dueDate", "terms", "credits"] as const).filter((k) => (k === r.key ? !on : block.rows.includes(k)));
              // Never the last row, nor the number while nothing else prints it.
              const allowed =
                next.length > 0 &&
                missingRequired(sections.map((s) => (s.id !== at.section ? s : { ...s, columns: s.columns.map((c, ci) => (ci !== at.column ? c : { ...c, blocks: c.blocks.map((b, bi) => (bi === at.index ? { ...block, rows: next } : b)) })) }))).length === 0;
              return (
                <label key={r.key} className="check">
                  <input type="checkbox" checked={on} disabled={!allowed} onChange={() => set([...path, "rows"], next)} />
                  {r.name}
                </label>
              );
            })}
          </div>
          {align}
          {style}
        </>
      );
    }
    case "party":
      return (
        <>
          <div className="check-grid">
            <label className="check">
              <input type="checkbox" checked={block.label} onChange={(e) => set([...path, "label"], e.target.checked)} />
              Label above
            </label>
            <label className="check">
              <input type="checkbox" checked={block.emphasis === "name"} onChange={(e) => set([...path, "emphasis"], e.target.checked ? "name" : "plain")} />
              Smaller details
            </label>
          </div>
          {style}
        </>
      );
    case "payment":
      return (
        <>
          <Choice
            label="Layout"
            name={`${name}-layout`}
            value={block.layout}
            options={[
              { value: "grid", name: "Grid" },
              { value: "list", name: "List" },
            ]}
            onChange={(v) => set([...path, "layout"], v)}
          />
          {block.layout === "grid" ? (
            <Choice
              label="Across"
              name={`${name}-across`}
              value={String(block.columns)}
              options={["1", "2", "3", "4"].map((v) => ({ value: v, name: v }))}
              onChange={(v) => set([...path, "columns"], Number(v))}
            />
          ) : null}
        </>
      );
    case "thankYou":
      return style;
    case "text":
      return align;
    case "image":
      return (
        <>
          {block.source === "picture" ? (
            <ImageChooser hash={block.asset} what="picture" onChosen={(h) => set([...path, "asset"], h)} />
          ) : ctx.business ? (
            <>
              <ImageChooser
                hash={ctx.business[block.source]}
                what={block.source}
                onChosen={(h) => ctx.business?.set(block.source as "logo" | "signature", h)}
                onRemove={() => ctx.business?.set(block.source as "logo" | "signature", undefined)}
                removeLabel={`Remove your ${block.source}`}
              />
              <p className="field-hint">Your {block.source} is your business’s: every design that places one shows it.</p>
            </>
          ) : null}
          <label className="field">
            <span>Width: {ptToMm(block.width)} mm</span>
            <input type="range" min={16} max={300} step={2} value={block.width} onChange={(e) => set([...path, "width"], Number(e.target.value))} />
          </label>
          {align}
          <RemoveBlock block={block} ctx={ctx} />
        </>
      );
    case "qr":
      return (
        <>
          <Choice
            label="Pays by"
            name={`${name}-payload`}
            value={block.payload}
            options={[
              { value: "transfer", name: "Bank transfer" },
              { value: "link", name: "Payment link" },
            ]}
            onChange={(v) => set([...path, "payload"], v)}
          />
          <p className="field-hint">
            {block.payload === "transfer"
              ? "A SEPA transfer of the amount due, to the IBAN in the payment details: euros only. Banking apps fill the transfer in."
              : "Type the link under the code, on the page — a PayPal.me or Stripe link. New invoices start with the one in Business settings."}
          </p>
          <label className="field">
            <span>Size: {ptToMm(block.size)} mm</span>
            <input type="range" min={56} max={200} step={4} value={block.size} onChange={(e) => set([...path, "size"], Number(e.target.value))} />
          </label>
          {block.payload === "transfer" ? (
            <label className="check">
              <input type="checkbox" checked={block.caption} onChange={(e) => set([...path, "caption"], e.target.checked)} />
              “Scan to pay” beneath it
            </label>
          ) : null}
          {align}
          <RemoveBlock block={block} ctx={ctx} />
        </>
      );
    default:
      return null;
  }
}

/** "Remove" for a block that "Add" made: one undo step; focus goes to the section's "Add" menu. */
function RemoveBlock({ block, ctx }: { block: Block; ctx: BlockContext }) {
  if (!canRemove(block)) return null;
  const label = blockLabel(block);
  return (
    <button
      type="button"
      className="btn btn-small btn-quiet ls-remove"
      aria-label={`Remove this block: ${label}`}
      onClick={() => {
        ctx.setSections(removeBlock(ctx.sections, ctx.at), `${label} removed: Ctrl/Cmd+Z brings it back`);
        ctx.afterRemove();
      }}
    >
      Remove this block
    </button>
  );
}

const SIZES = [
  { value: "", name: "As designed" },
  { value: "small", name: "Small" },
  { value: "body", name: "Body" },
  { value: "heading", name: "Heading" },
  { value: "title", name: "Title" },
] as const;
const WEIGHTS = [
  { value: "", name: "As designed" },
  { value: "400", name: "Regular" },
  { value: "500", name: "Medium" },
  { value: "600", name: "Semibold" },
  { value: "700", name: "Bold" },
] as const;
const COLORS = [
  { value: "", name: "As designed" },
  { value: "ink", name: "Text" },
  { value: "muted", name: "Labels" },
  { value: "accent", name: "Accent" },
] as const;

/** A block's text look, within the theme: a size, weight and colour role each, or the block's own. */
function StyleFields({ style, onChange }: { style: TextStyle; onChange: (s: TextStyle | undefined) => void }) {
  const put = (key: "size" | "weight" | "color", raw: string) => {
    const { [key]: _old, ...rest } = style;
    const next: TextStyle = raw === "" ? rest : { ...rest, [key]: key === "weight" ? Number(raw) : raw };
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };
  return (
    <div className="style-fields">
      <Select label="Size" value={style.size ?? ""} options={SIZES} onChange={(v) => put("size", v)} />
      <Select label="Weight" value={style.weight === undefined ? "" : String(style.weight)} options={WEIGHTS} onChange={(v) => put("weight", v)} />
      <Select label="Colour" value={style.color ?? ""} options={COLORS} onChange={(v) => put("color", v)} />
    </div>
  );
}

// ── small parts ─────────────────────────────────────────────────────────────

function Select({ label, value, options, onChange }: { label: string; value: string; options: ReadonlyArray<{ value: string; name: string }>; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** One choice of a few, as the panel's segmented radios. */
export function Choice<V extends string>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: V | string;
  options: ReadonlyArray<{ value: V; name: string }>;
  onChange: (v: V) => void;
}) {
  return (
    <div className="choice">
      <span className="choice-label" id={`${name}-label`}>
        {label}
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={`${name}-label`}>
        {options.map((o) => (
          <label key={o.value} className={`segment${value === o.value ? " is-on" : ""}`}>
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.name}
          </label>
        ))}
      </div>
    </div>
  );
}

function IconButton({
  label,
  action,
  disabled,
  locked,
  pressed,
  title,
  onClick,
  children,
}: {
  label: string;
  /** Which move it makes, so focus can come back to it after the move. */
  action?: string;
  disabled?: boolean;
  /** Not available, but focusable, so its reason (title, and what `onClick` says) is reachable. */
  locked?: boolean;
  pressed?: boolean;
  title?: string | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="btn-icon ls-icon"
      aria-label={label}
      data-action={action}
      title={title ?? label}
      disabled={disabled}
      {...(locked ? { "aria-disabled": true } : {})}
      {...(pressed !== undefined ? { "aria-pressed": pressed } : {})}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const svg = { width: 14, height: 14, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

function Arrow({ dir }: { dir: "up" | "down" | "left" | "right" }) {
  const rotate = { up: 0, right: 90, down: 180, left: 270 }[dir];
  return (
    <svg {...svg} style={{ transform: `rotate(${rotate}deg)` }}>
      <path d="M8 13V3M4 7l4-4 4 4" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg {...svg} width={12} height={12} style={{ transform: open ? "rotate(90deg)" : undefined, transition: "transform 120ms ease-out" }}>
      <path d="M6 3l5 5-5 5" />
    </svg>
  );
}

function Eye({ off }: { off: boolean }) {
  return off ? (
    <svg {...svg}>
      <path d="M2 2l12 12M6.5 6.6A2 2 0 0 0 9.4 9.5M4.2 4.3C2.9 5.2 1.9 6.5 1.5 8c1 3 3.8 5 6.5 5 1.3 0 2.5-.4 3.6-1.1M7 3.1c.3 0 .7-.1 1-.1 2.7 0 5.5 2 6.5 5-.3.9-.7 1.7-1.3 2.4" />
    </svg>
  ) : (
    <svg {...svg}>
      <path d="M1.5 8c1-3 3.8-5 6.5-5s5.5 2 6.5 5c-1 3-3.8 5-6.5 5s-5.5-2-6.5-5z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

function Grip() {
  return (
    <svg width={10} height={14} viewBox="0 0 10 14" aria-hidden="true" fill="currentColor">
      {[2, 7, 12].flatMap((y) => [<circle key={`a${y}`} cx="3" cy={y} r="1.2" />, <circle key={`b${y}`} cx="7" cy={y} r="1.2" />])}
    </svg>
  );
}
