import type { Document } from "@inevoice/core";
import {
  ACCENT_SWATCHES,
  accentUse,
  backgroundsOf,
  contrastNeeded,
  DENSITY,
  designContrast,
  fixContrast,
  FONT_PAIRINGS,
  isStarterId,
  MARGIN_PRESETS,
  NEUTRAL_TONES,
  pairingOf,
  STARTER_DESIGNS,
  toneOf,
  type ColorRole,
  type ContrastProblem,
  type Design,
} from "@inevoice/document";
import type { PathStep } from "@inevoice/engine";
import { BUNDLED_FONTS } from "@inevoice/render";
import { useEffect, useId, useRef, useState } from "react";
import { useCommand, useQuery } from "../engine";
import { MARGIN_MM, mmToPt, ptToMm } from "./designUnits";
import { DesignGallery, type PreviewSource } from "./DesignGallery";
import { LayoutEditor, TableOptions, type BusinessImages } from "./LayoutPanel";

/** The page's width, pt, by paper size. */
const PAPER_WIDTH = { a4: 595.28, letter: 612 } as const;

/**
 * The theme editor (DS1): the design a document is shown in — its fonts,
 * colours, spacing, paper and margins. Every control is a command on the
 * engine, so each change shows on the page at once (one render) and undoes
 * with Ctrl/Cmd+Z; a control dragged is one undo step. Changing a starter
 * design makes the user's own copy first (PLAN decision 27).
 *
 * Choices are curated (`@inevoice/document`'s options) so that every one
 * reads well; a colour picked freely is checked against WCAG AA where it
 * prints, with a one-click fix.
 */
export function DesignPanel({ doc, design, editable, preview }: { doc: Document; design: Design; editable: boolean; preview: PreviewSource }) {
  const run = useCommand();
  const library = useQuery({ type: "designs" });
  const saved = library?.designs ?? [];
  const starter = isStarterId(design.id);
  const usedBy = saved.find((d) => d.id === design.id)?.usedBy ?? 0;
  const theme = design.theme;
  const set = (path: PathStep[], value: unknown) =>
    void run({ type: "editDesign", documentId: doc.id, edit: { op: "set", path: path as never, value: value as never } });
  // The logo and the signature are the business's (DS3): set there, for every design.
  const directory = useQuery({ type: "directory" });
  const owner = directory?.businesses.find((b) => b.id === doc.businessId);
  const business: BusinessImages | undefined = owner
    ? {
        logo: owner.logo,
        signature: owner.signature,
        set: (which, hash) => void run({ type: "editBusiness", id: owner.id, edit: { op: "set", path: [which], value: hash } }),
      }
    : undefined;
  const [browsing, setBrowsing] = useState(false);
  const [said, say] = useState("");
  const use = accentUse(design);
  const problems = designContrast(design);
  usePreviewFonts();

  return (
    <div className="design-panel">
      <section className="side-section" aria-labelledby="design-heading">
        <h2 id="design-heading">Design</h2>
        <div className="design-current">
          <span className="design-current-name">{design.name}</span>
          {editable ? (
            <button
              type="button"
              className="btn btn-small"
              aria-expanded={browsing}
              aria-controls={`gallery-${doc.id}`}
              onClick={() => setBrowsing(!browsing)}
            >
              {browsing ? "Close the designs" : "Change design"}
            </button>
          ) : null}
        </div>
        {editable && library !== undefined && !starter && !saved.some((d) => d.id === design.id) ? (
          <p className="side-note">Deleted from your designs: this draft keeps it until you choose another.</p>
        ) : null}
        {browsing && editable ? (
          <div id={`gallery-${doc.id}`}>
            <DesignGallery doc={doc} saved={saved} source={preview} say={say} />
          </div>
        ) : null}
        {!editable ? (
          <p className="side-note">An issued document keeps the design it was issued in.</p>
        ) : starter ? (
          <p className="side-note">Changing anything below makes your own copy of {design.name}, used by this draft. {design.name} itself stays as it is.</p>
        ) : (
          <>
            <NameField name={design.name} onCommit={(name) => set(["name"], name)} />
            {usedBy > 1 ? (
              <p className="side-note">
                Used by {usedBy} drafts: a change here restyles all of them. Issued documents keep their look.
              </p>
            ) : null}
          </>
        )}
        {editable ? (
          <button
            type="button"
            className="btn btn-small btn-quiet design-save"
            onClick={() =>
              void run({ type: "duplicateDesign", designId: design.id, documentId: doc.id }).then(
                (r) => r.ok && say("Saved as your own design, now used by this draft: it is under Your designs. Ctrl/Cmd+Z goes back."),
              )
            }
          >
            Save as my design
          </button>
        ) : null}
        <p className="visually-hidden" role="status" aria-live="polite">
          {said}
        </p>
      </section>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Fonts</legend>
        <div className="pairings" role="radiogroup" aria-label="Font pairing">
          {FONT_PAIRINGS.map((p) => {
            const checked = pairingOf(theme)?.id === p.id;
            return (
              <label key={p.id} className={`pairing${checked ? " is-on" : ""}`}>
                <input
                  type="radio"
                  name={`pairing-${doc.id}`}
                  checked={checked}
                  onChange={() => set(["theme", "font"], { heading: p.heading, body: p.body })}
                />
                <span className="pairing-sample" aria-hidden="true">
                  <span style={{ fontFamily: previewFamily(p.heading), fontWeight: 600 }}>Invoice</span>
                  <span style={{ fontFamily: previewFamily(p.body) }}>1,250.00 · Consulting</span>
                </span>
                <span className="pairing-name">
                  {p.name}
                  <span className="muted">{p.heading === p.body ? p.heading : `${p.heading} + ${p.body}`}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Colour</legend>
        <div className="swatch-row" role="radiogroup" aria-label="Accent: the title and the amount due">
          {ACCENT_SWATCHES.map((s) => (
            <label key={s.color} className="swatch" title={s.name}>
              <input type="radio" name={`accent-${doc.id}`} checked={theme.color.accent === s.color} onChange={() => set(["theme", "color", "accent"], s.color)} />
              <span className="swatch-chip" style={{ background: s.color }} aria-hidden="true" />
              <span className="visually-hidden">{s.name}</span>
            </label>
          ))}
          <label className="swatch swatch-custom" title="Another colour">
            <input
              type="color"
              aria-label="Another accent colour"
              value={theme.color.accent}
              onChange={(e) => set(["theme", "color", "accent"], e.target.value.toLowerCase())}
            />
          </label>
        </div>
        <p className="field-hint">Accent: the title and the amount due — and the table's header or the amount's band, where the layout fills them with it.</p>
        <div className="tones" role="radiogroup" aria-label="Neutrals: text, labels, lines and shading">
          {NEUTRAL_TONES.map((t) => (
            <label key={t.id} className={`tone${toneOf(theme)?.id === t.id ? " is-on" : ""}`}>
              <input
                type="radio"
                name={`tone-${doc.id}`}
                checked={toneOf(theme)?.id === t.id}
                onChange={() => set(["theme", "color"], { ...t.colors, accent: theme.color.accent })}
              />
              <span className="tone-chips" aria-hidden="true">
                {[t.colors.ink, t.colors.muted, t.colors.rule, t.colors.fill].map((c, i) => (
                  <span key={i} style={{ background: c }} />
                ))}
              </span>
              {t.name}
            </label>
          ))}
        </div>
        <details className="design-more">
          <summary>Each colour</summary>
          <div className="color-fields">
            <ColorField label="Text" value={theme.color.ink} onChange={(v) => set(["theme", "color", "ink"], v)} />
            <ColorField label="Labels" value={theme.color.muted} onChange={(v) => set(["theme", "color", "muted"], v)} />
            <ColorField label="Lines" value={theme.color.rule} onChange={(v) => set(["theme", "color", "rule"], v)} />
            <ColorField label="Shading" value={theme.color.fill} onChange={(v) => set(["theme", "color", "fill"], v)} />
          </div>
        </details>
        {problems.length > 0 ? (
          <ContrastWarnings
            problems={problems}
            onFix={(role) => set(["theme", "color", role], fixContrast(theme.color[role], backgroundsOf(theme, role, use), contrastNeeded(theme, role, use)))}
          />
        ) : null}
      </fieldset>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Lines and totals</legend>
        <TableOptions design={design} set={set} name={`table-${doc.id}`} />
      </fieldset>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Layout</legend>
        <p className="field-hint">The page, top to bottom: open a section to change its columns and blocks.</p>
        <LayoutEditor
          design={design}
          set={set}
          contentWidth={PAPER_WIDTH[doc.paperSize] - design.margins.left - design.margins.right}
          newId={() => `s-${crypto.randomUUID().slice(0, 8)}`}
          business={business}
        />
      </fieldset>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Spacing</legend>
        <label className="field">
          <span>Space between blocks</span>
          <span className="range-row">
            <span className="muted" aria-hidden="true">Compact</span>
            <input
              type="range"
              min={DENSITY.min}
              max={DENSITY.max}
              step={DENSITY.step}
              value={theme.density}
              aria-valuetext={densityWord(theme.density)}
              onChange={(e) => set(["theme", "density"], Math.round(Number(e.target.value) * 100) / 100)}
            />
            <span className="muted" aria-hidden="true">Airy</span>
          </span>
        </label>
      </fieldset>

      <fieldset className="side-section design-group" disabled={!editable}>
        <legend>Page</legend>
        <label className="field">
          <span>Paper</span>
          <select value={doc.paperSize} onChange={(e) => void run({ type: "editDocument", id: doc.id, edit: { op: "set", path: ["paperSize"], value: e.target.value } })}>
            <option value="a4">A4</option>
            <option value="letter">US Letter</option>
          </select>
        </label>
        <div className="segmented" role="radiogroup" aria-label="Margins">
          {MARGIN_PRESETS.map((m) => {
            const on = (["top", "right", "bottom", "left"] as const).every((k) => design.margins[k] === m.margins[k]);
            return (
              <label key={m.id} className={`segment${on ? " is-on" : ""}`}>
                <input type="radio" name={`margins-${doc.id}`} checked={on} onChange={() => set(["margins"], m.margins)} />
                {m.name}
              </label>
            );
          })}
        </div>
        <div className="margin-fields">
          {(["top", "right", "bottom", "left"] as const).map((side) => (
            <MarginField key={side} side={side} pt={design.margins[side]} onCommit={(pt) => set(["margins", side], pt)} />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

const ROLE_WORDS: Record<ColorRole, string> = { ink: "Text", muted: "Labels", accent: "The accent" };
const FIX_WORDS: Record<ColorRole, string> = { ink: "Make the text readable", muted: "Make the labels readable", accent: "Make the accent readable" };

function ContrastWarnings({ problems, onFix }: { problems: ContrastProblem[]; onFix: (role: ColorRole) => void }) {
  const roles = [...new Set(problems.map((p) => p.role))];
  return (
    <div className="contrast-warn" role="status">
      <p className="contrast-title">Hard to read</p>
      <ul>
        {problems.map((p) => (
          <li key={`${p.role}-${p.background}`}>
            {ROLE_WORDS[p.role]} on {p.background === "page" ? "the page" : "shading"}: {p.ratio.toFixed(1)}:1 — print needs {p.needs}:1 or more.
          </li>
        ))}
      </ul>
      <div className="contrast-fixes">
        {roles.map((role) => (
          <button key={role} type="button" className="btn btn-small" onClick={() => onFix(role)}>
            {FIX_WORDS[role]}
          </button>
        ))}
      </div>
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="color-field">
      <input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value.toLowerCase())} />
      <span aria-hidden="true">{label}</span>
      <code>{value}</code>
    </label>
  );
}

/**
 * A text field over an engine value: it keeps only what is being typed, and
 * takes the engine's value whenever it is not focused (an undo, another tab).
 */
function useDraftText(value: string): [string, (v: string) => void, { onFocus: () => void; onBlur: () => void }] {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  return [
    text,
    setText,
    {
      onFocus: () => void (focused.current = true),
      onBlur: () => {
        focused.current = false;
        setText(value);
      },
    },
  ];
}

function NameField({ name, onCommit }: { name: string; onCommit: (name: string) => void }) {
  const [text, setText, focus] = useDraftText(name);
  const blank = text.trim() === "";
  const hint = useId();
  return (
    <label className="field">
      <span>Name</span>
      <input
        value={text}
        maxLength={80}
        aria-invalid={blank}
        aria-describedby={blank ? hint : undefined}
        {...focus}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() !== "") onCommit(e.target.value);
        }}
      />
      {blank ? (
        <span id={hint} className="field-hint">
          A design needs a name; it keeps “{name}” until it has one.
        </span>
      ) : null}
    </label>
  );
}

const SIDE_WORDS = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" } as const;

function MarginField({ side, pt, onCommit }: { side: keyof typeof SIDE_WORDS; pt: number; onCommit: (pt: number) => void }) {
  const [text, setText, focus] = useDraftText(String(ptToMm(pt)));
  const invalid = mmToPt(text) === undefined;
  return (
    <label className="field">
      <span>{SIDE_WORDS[side]}, mm</span>
      <input
        type="number"
        inputMode="decimal"
        min={MARGIN_MM.min}
        max={MARGIN_MM.max}
        step={1}
        value={text}
        aria-invalid={invalid}
        title={`${MARGIN_MM.min} to ${MARGIN_MM.max} mm`}
        {...focus}
        onChange={(e) => {
          setText(e.target.value);
          const next = mmToPt(e.target.value);
          if (next !== undefined) onCommit(next);
        }}
      />
    </label>
  );
}

function densityWord(d: number): string {
  return d < 0.9 ? "Compact" : d > 1.1 ? "Airy" : "Normal";
}

/** The name a family is previewed under: apart from the UI's own Inter, so loading these never restyles the app. */
function previewFamily(family: string): string {
  return `"Inevoice preview ${family}"`;
}

const FAMILY_FILES: Array<[string, RegExp]> = [
  ["Inter", /^Inter-(400|600)\.ttf$/],
  ["Noto Sans", /^NotoSans_(400Regular|600SemiBold)\.ttf$/],
  ["Source Serif 4", /^SourceSerif4_(400Regular|600SemiBold)\.ttf$/],
  ["Source Sans 3", /^SourceSans3_(400Regular|600SemiBold)\.ttf$/],
  ["Playfair Display", /^PlayfairDisplay_(400Regular|600SemiBold)\.ttf$/],
  ["IBM Plex Sans", /^IBMPlexSans_(400Regular|600SemiBold)\.ttf$/],
];

let previewsAdded = false;
/**
 * Registers the pairings' faces (400 and 600) for their previews, once, the
 * first time the panel opens: the same files the renderer sets the page in,
 * served by the app and precached, so the previews work offline.
 */
function usePreviewFonts(): void {
  useEffect(() => {
    if (previewsAdded || typeof FontFace === "undefined") return;
    previewsAdded = true;
    for (const font of BUNDLED_FONTS) {
      const match = FAMILY_FILES.find(([, re]) => re.test(font.name));
      if (!match) continue;
      const weight = /(600|SemiBold)/.test(font.name) ? "600" : "400";
      const face = new FontFace(previewFamily(match[0]).slice(1, -1), `url(${font.url})`, { weight });
      document.fonts.add(face);
      // A preview that cannot load falls back to the UI's font: the choice still works.
      face.load().catch(() => {});
    }
  }, []);
}
