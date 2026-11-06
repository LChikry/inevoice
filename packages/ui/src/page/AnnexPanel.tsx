import { annexLetter, type Annex } from "@inevoice/core/v3";
import { useEffect, useRef, useState } from "react";
import { useCommand, useEngine } from "../engine";
import { TextInput } from "../fields";

/**
 * **Annexes** (task PV3): the PDFs attached to a document, lettered by their
 * place in the list. Attach (the file is stored once, by its hash), retitle,
 * reorder (the letters follow), remove (its citations go with it). The
 * first page of each shows as a thumbnail, made lazily — pdf.js loads only
 * when a document has an annex.
 */
export function AnnexPanel({ documentId, annexes, editable }: { documentId: string; annexes: Annex[]; editable: boolean }) {
  const run = useCommand();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();

  const attach = async (files: FileList | null) => {
    setProblem(undefined);
    for (const file of Array.from(files ?? [])) {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        setProblem(`${file.name} is not a PDF: only PDFs can be attached.`);
        continue;
      }
      setBusy(`Attaching ${file.name}…`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const stored = await run({ type: "putAsset", asset: { mediaType: "application/pdf", originalName: file.name, bytes } });
      if (!stored.ok) {
        setProblem(`${file.name} could not be stored: ${stored.error.message}`);
        continue;
      }
      await run({
        type: "editDocument",
        id: documentId,
        edit: {
          op: "attachAnnex",
          annex: { id: crypto.randomUUID(), assetHash: stored.value as string, title: file.name.replace(/\.pdf$/i, "") },
        },
      });
    }
    setBusy(undefined);
  };

  return (
    <section className="side-section" aria-labelledby="annexes-heading">
      <header className="side-head">
        <h2 id="annexes-heading">Annexes</h2>
        {editable ? (
          <>
            <button type="button" className="btn btn-quiet" onClick={() => input.current?.click()}>
              Attach PDF
            </button>
            <input
              ref={input}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              onChange={(e) => {
                void attach(e.target.files);
                e.target.value = "";
              }}
            />
          </>
        ) : null}
      </header>
      {busy ? <p className="side-note" role="status">{busy}</p> : null}
      {problem ? <p className="side-problem" role="alert">{problem}</p> : null}
      {annexes.length === 0 ? (
        <p className="side-note">
          No annexes. Attach a PDF — a survey, a timesheet — and cite it from a line with its letter.
        </p>
      ) : (
        <ol className="annex-list">
          {annexes.map((a, i) => (
            <li key={a.id} className="annex">
              <Thumbnail hash={a.assetHash} />
              <div className="annex-body">
                <span className="annex-letter" aria-hidden="true">
                  {annexLetter(i)}
                </span>
                {editable ? (
                  <TextInput
                    aria-label={`Annex ${annexLetter(i)} title`}
                    value={a.title}
                    placeholder="Title"
                    onValue={(v) => run({ type: "editDocument", id: documentId, edit: { op: "set", path: ["annexes", { id: a.id }, "title"], value: v } })}
                  />
                ) : (
                  <span>{a.title || "Untitled"}</span>
                )}
              </div>
              {editable ? (
                <div className="annex-actions">
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Move annex ${annexLetter(i)} up`}
                    disabled={i === 0}
                    onClick={() => run({ type: "editDocument", id: documentId, edit: { op: "moveAnnex", annexId: a.id, to: i - 1 } })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Move annex ${annexLetter(i)} down`}
                    disabled={i === annexes.length - 1}
                    onClick={() => run({ type: "editDocument", id: documentId, edit: { op: "moveAnnex", annexId: a.id, to: i + 1 } })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Remove annex ${annexLetter(i)}`}
                    onClick={() => run({ type: "editDocument", id: documentId, edit: { op: "removeAnnex", annexId: a.id } })}
                  >
                    ✕
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const thumbs = new Map<string, Promise<string>>();

function Thumbnail({ hash }: { hash: string }) {
  const engine = useEngine();
  const [src, setSrc] = useState<string | undefined>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let p = thumbs.get(hash);
    if (!p) {
      p = engine.readAsset(hash).then(async (asset) => {
        if (!asset) throw new Error("not stored");
        const { firstPageThumbnail } = await import("./thumbnail");
        return firstPageThumbnail(asset.bytes, 96);
      });
      thumbs.set(hash, p);
      p.catch(() => thumbs.delete(hash));
    }
    p.then(
      (s) => alive && setSrc(s),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [engine, hash]);
  return (
    <div className="annex-thumb" aria-hidden="true">
      {src ? <img src={src} alt="" /> : failed ? <span>PDF</span> : null}
    </div>
  );
}
