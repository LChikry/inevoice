import type { Document } from "@inevoice/core";
import { STARTER_DESIGNS, type Design, type PageData } from "@inevoice/document";
import type { DesignSummary } from "@inevoice/engine";
import { RenderClient, type ImageFile } from "@inevoice/render";
import { useEffect, useRef, useState } from "react";
import { useCommand } from "../engine";
import { useRenderWorkerFactory } from "../render";
import { firstPageSvg } from "./galleryPreview";

/** What a preview is made of: this document's print view in a design, and the images it prints. */
export interface PreviewSource {
  data: (design: Design) => PageData;
  images: readonly ImageFile[];
}

interface Queue {
  /** Each design rendered, as it was (JSON): it is rendered again once it differs. */
  done: Map<string, string>;
  queue: Design[];
  busy?: { docKey: string; design: Design } | undefined;
  seq: number;
  /** Object URLs made, revoked when the gallery closes. */
  made: string[];
  start: () => void;
}

/**
 * The previews' renderer: a render worker of its own, started when the
 * gallery opens and stopped when it closes, so previews never queue behind
 * the page's edits (nor the page behind them). One design at a time; a
 * design is rendered again only when it changed (a saved one being edited).
 */
function usePreviews(designs: readonly Design[], source: PreviewSource): ReadonlyMap<string, string> {
  const create = useRenderWorkerFactory();
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const latest = useRef(source);
  latest.current = source;
  const state = useRef<Queue | undefined>(undefined);

  useEffect(() => {
    const client = new RenderClient(create);
    const s: Queue = { done: new Map(), queue: [], seq: 0, made: [], start: () => undefined };
    state.current = s;
    const next = () => {
      const design = s.queue.shift();
      s.busy = undefined;
      if (!design) return;
      const docKey = `gallery-${design.id}-${++s.seq}`;
      s.busy = { docKey, design };
      client.render({ docKey, design, data: latest.current.data(design), images: latest.current.images, full: true });
    };
    const offRendered = client.onRendered((r) => {
      const busy = s.busy;
      if (!busy || r.docKey !== busy.docKey || !r.pages[0]) return;
      const url = URL.createObjectURL(new Blob([firstPageSvg(r.svg, r.pages[0])], { type: "image/svg+xml" }));
      s.made.push(url);
      s.done.set(busy.design.id, JSON.stringify(busy.design));
      setUrls((m) => new Map(m).set(busy.design.id, url));
      next();
    });
    // A design that cannot be laid out keeps its blank card; the next one goes on.
    const offError = client.onError(() => next());
    s.start = () => {
      if (!s.busy) next();
    };
    return () => {
      offRendered();
      offError();
      client.terminate();
      for (const u of s.made) URL.revokeObjectURL(u);
      state.current = undefined;
    };
  }, [create]);

  const key = designs.map((d) => JSON.stringify(d)).join("\n");
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const changed = designs.filter((d) => s.done.get(d.id) !== JSON.stringify(d) && !s.queue.some((q) => q.id === d.id) && s.busy?.design.id !== d.id);
    s.queue.push(...changed);
    s.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `designs`' content
  }, [key]);
  return urls;
}

/**
 * The design gallery (DS4): every starter and every saved design, each a
 * preview of this document's first page in it. Choosing one shows the
 * draft in it (one undo step, like any edit); a saved design can be
 * duplicated, deleted (undo brings it back; its drafts keep their look) or
 * used for every draft.
 */
export function DesignGallery({
  doc,
  saved,
  source,
  say,
}: {
  doc: Document;
  saved: readonly DesignSummary[];
  source: PreviewSource;
  say: (message: string) => void;
}) {
  const run = useCommand();
  const all = [...STARTER_DESIGNS, ...saved.map((s) => s.design)];
  const urls = usePreviews(all, source);
  const yours = useRef<HTMLHeadingElement>(null);
  const use = (d: Design) => {
    if (d.id === doc.designId) return;
    void run({ type: "editDocument", id: doc.id, edit: { op: "set", path: ["designId"], value: d.id } }).then((r) => {
      if (r.ok) say(`Shown in ${d.name}. Ctrl/Cmd+Z goes back.`);
    });
  };
  const card = (d: Design) => {
    const current = d.id === doc.designId;
    return (
      <button type="button" className="gallery-card" aria-pressed={current} onClick={() => use(d)}>
        <span className="gallery-page" aria-hidden="true">
          {urls.get(d.id) ? <img src={urls.get(d.id)} alt="" /> : null}
        </span>
        <span className="gallery-name">
          {d.name}
          {current ? <span className="gallery-current"> · in use</span> : null}
        </span>
      </button>
    );
  };
  return (
    <div className="gallery">
      <h3 className="gallery-heading">Starters</h3>
      <ul className="gallery-grid">
        {STARTER_DESIGNS.map((d) => (
          <li key={d.id}>{card(d)}</li>
        ))}
      </ul>
      <h3 className="gallery-heading" ref={yours} tabIndex={-1}>
        Your designs
      </h3>
      {saved.length === 0 ? (
        <p className="side-note">None yet. Change anything in a starter, or “Save as my design”, and it is kept here.</p>
      ) : (
        <ul className="gallery-grid">
          {saved.map((s) => (
            <li key={s.id}>
              {card(s.design)}
              <span className="gallery-uses">{s.usedBy === 0 ? "No draft uses it" : s.usedBy === 1 ? "1 draft" : `${s.usedBy} drafts`}</span>
              <span className="gallery-actions">
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  aria-label={`Duplicate ${s.name}`}
                  onClick={() =>
                    void run({ type: "duplicateDesign", designId: s.id }).then((r) => r.ok && say(`${s.name} duplicated: the copy is under Your designs.`))
                  }
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  aria-label={`Use ${s.name} for every draft`}
                  onClick={() =>
                    void run({ type: "useDesignForDrafts", designId: s.id }).then(
                      (r) => r.ok && say(`Every draft is shown in ${s.name}. Issued documents keep theirs. Ctrl/Cmd+Z goes back.`),
                    )
                  }
                >
                  All drafts
                </button>
                <button
                  type="button"
                  className="btn btn-small btn-quiet"
                  aria-label={`Delete ${s.name}`}
                  onClick={() =>
                    void run({ type: "deleteDesign", designId: s.id }).then((r) => {
                      if (!r.ok) return;
                      say(`${s.name} deleted${s.usedBy > 0 ? ": the drafts on it keep their look" : ""}. Ctrl/Cmd+Z brings it back.`);
                      yours.current?.focus();
                    })
                  }
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
