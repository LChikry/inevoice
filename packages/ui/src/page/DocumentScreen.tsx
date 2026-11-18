import {
  CURRENCY_CODES,
  formatDate,
  formatMoney,
  parseAmount,
  type CurrencyCode,
  type Document,
} from "@inevoice/core";
import { designAssets, qrKinds, recordView, type ClosedField, type Design, type ViewOptions } from "@inevoice/document";
import type { DocumentView } from "@inevoice/engine";
import { hanPreference, type ExportRequest } from "@inevoice/render";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useCommand, useEngine, useQuery } from "../engine";
import { useRenderClient } from "../render";
import { saveFile } from "../save";
import { ErrorBoundary } from "../errors";
// The Sheet view loads when first opened: it is not on the first screen.
const LineSheet = lazy(() => import("../sheet/LineSheet").then((m) => ({ default: m.LineSheet })));
// So is the Design tab (6 kB gzip: the theme editor, its options and contrast checks).
const DesignPanel = lazy(() => import("./DesignPanel").then((m) => ({ default: m.DesignPanel })));
import { AnnexPanel } from "./AnnexPanel";
import { IssueDialog } from "./IssueDialog";
import { LineTools } from "./LineTools";
import { PageCanvas, useCurrentPage, type ZoomControls } from "./PageCanvas";
import { describe, PageEditor, type FocusRequest } from "./PageEditor";
import { usePageImages, type PageImages } from "./images";
import { ZOOM_STEPS } from "./zoom";

/**
 * A document, open: the Page view with its toolbar and side panel. Drafts
 * are edited on the page; an issued document is shown as it was issued, and
 * offers its stored PDF and a credit note instead.
 */
export function DocumentScreen({ documentId, onNavigate }: { documentId: string; onNavigate: (to: string) => void }) {
  const view = useQuery({ type: "document", id: documentId });
  if (view === undefined) return <p className="screen-note">Opening…</p>;
  if (view === null) {
    return (
      <div className="screen-empty">
        <h1>This document is not here</h1>
        <p>It was deleted, or the link is wrong. Undo (Ctrl/Cmd+Z) brings back a draft deleted a moment ago.</p>
        <button type="button" className="btn" onClick={() => onNavigate("home")}>
          Back to documents
        </button>
      </div>
    );
  }
  // An issued document's design is the one it was issued in, read with its record: a moment.
  if (view.design === undefined) return <p className="screen-note">Opening…</p>;
  return <DocumentOpen key={documentId} documentId={documentId} view={view} design={view.design} onNavigate={onNavigate} />;
}

type SideTab = "details" | "design";

/**
 * How to draw a payment QR, once loaded: the encoder is loaded only when a
 * design has a QR (it is not on the first screen), then kept.
 */
let qrDraw: Promise<(text: string) => string> | undefined;
function useQrDraw(needed: boolean): { draw?: (text: string) => string; failed?: string } {
  const [state, setState] = useState<{ draw?: (text: string) => string; failed?: string }>({});
  useEffect(() => {
    if (!needed || state.draw || state.failed) return;
    let live = true;
    qrDraw ??= import("@inevoice/document/qr").then((m) => (text: string) => m.qrSvg(text).svg);
    qrDraw.then(
      (draw) => live && setState({ draw }),
      (err: unknown) => {
        qrDraw = undefined; // tried again on the next open
        console.error("[page] the QR encoder could not be loaded", err);
        // The page opens without its QR rather than wait for ever, and says so.
        if (live) setState({ failed: "The payment QR could not be drawn: part of the app did not load. Reload the app to print it." });
      },
    );
    return () => {
      live = false;
    };
  }, [needed, state]);
  return state;
}

function DocumentOpen({
  documentId,
  view,
  design,
  onNavigate,
}: {
  documentId: string;
  view: DocumentView;
  design: Design;
  onNavigate: (to: string) => void;
}) {
  const doc = view.document;
  const editable = doc.status === "draft";
  // The side panel's tab, remembered across documents.
  const [tab, setTab] = useState<SideTab>(() => {
    try {
      return localStorage.getItem("inevoice.sideTab") === "design" ? "design" : "details";
    } catch {
      return "details";
    }
  });
  const chooseTab = (next: SideTab) => {
    setTab(next);
    try {
      localStorage.setItem("inevoice.sideTab", next);
    } catch {
      // Not kept (private mode): the choice holds for this visit.
    }
  };
  // The empty optional field being added from "Add to the page", shown
  // while the user is in it; put away when they leave it empty (the Page
  // view is the PDF, so an empty optional field takes no room otherwise).
  const [adding, setAdding] = useState<string | undefined>();
  // The images the page prints (DS3): a draft's business's logo and
  // signature, and the design's pictures. An issued document's design holds
  // its own (issuing froze them), so it is given no business images.
  const library = useQuery({ type: "directory" });
  const business = editable ? library?.businesses.find((b) => b.id === doc.businessId) : undefined;
  const kinds = useMemo(() => qrKinds(design), [design]);
  const { draw, failed: qrFailed } = useQrDraw(kinds.size > 0);
  const qr = useMemo(() => (draw ? { kinds, draw } : undefined), [kinds, draw]);
  const wanted = useMemo(
    () => ({ logo: business?.logo, signature: business?.signature, ...Object.fromEntries(designAssets(design).map((h) => [h, h])) }),
    [business?.logo, business?.signature, design],
  );
  // A draft waits for its business too: drawn without it, its logo would arrive a moment later.
  const images = usePageImages(editable && library === undefined ? undefined : wanted);
  const { data, fields, closed } = useMemo(
    () =>
      recordView(doc, view.totals, {
        mode: editable ? "edit" : "print",
        images: images.paths,
        ...(qr ? { qr } : {}),
        ...(adding ? { open: new Set([adding]) } : {}),
      }),
    [doc, view.totals, editable, adding, images.paths, qr],
  );
  // The gallery's previews (DS4): this document in print, in any design.
  const preview = useMemo(
    () => ({
      data: (d: Design) =>
        recordView(doc, view.totals, { mode: "print", images: images.paths, ...(draw ? { qr: { kinds: qrKinds(d), draw } } : {}) }).data,
      images: images.files,
    }),
    [doc, view.totals, images, draw],
  );
  // Whose Han characters these most likely are: the client's country, the
  // business's, then the browser's languages (the font loaded for them).
  const han = useMemo(
    () => hanPreference([doc.buyer?.address.country, doc.seller.address.country], navigator.languages),
    [doc.buyer?.address.country, doc.seller.address.country],
  );
  const onFocusField = useCallback((id: string | undefined) => setAdding((cur) => (cur === id ? cur : undefined)), []);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [focusedLine, setFocusedLine] = useState<string | undefined>();
  const [focusRequest, setFocusRequest] = useState<FocusRequest | undefined>();
  const [issuing, setIssuing] = useState(false);
  // The Sheet view beside the page (SV1); remembered across documents.
  const [sheetOpen, setSheetOpen] = useState(() => {
    try {
      return localStorage.getItem("inevoice.sheetOpen") === "1";
    } catch {
      return false;
    }
  });
  const toggleSheet = () =>
    setSheetOpen((open) => {
      try {
        localStorage.setItem("inevoice.sheetOpen", open ? "0" : "1");
      } catch {
        // Not kept (private mode): the choice holds for this visit.
      }
      return !open;
    });
  const [notice, setNotice] = useState<string | undefined>();
  const onWarnings = useCallback((w: string[]) => setWarnings((old) => (old.join() === w.join() ? old : w)), []);

  const title =
    doc.status === "issued"
      ? `${doc.kind === "creditNote" ? "Credit note" : "Invoice"} ${doc.number}`
      : doc.kind === "creditNote"
        ? "Credit note (draft)"
        : "Invoice (draft)";

  return (
    <div className={`doc-screen${sheetOpen ? " with-sheet" : ""}`}>
      <ErrorBoundary region="the page" id="page" wayOut={{ label: "Back to documents", go: () => onNavigate("home") }}>
      {/* The images are read first (a moment): the page never shows them arriving. */}
      {!images.ready || (kinds.size > 0 && !draw && !qrFailed) ? <p className="screen-note">Opening…</p> : (
      <PageCanvas
        documentId={documentId}
        design={design}
        data={data}
        fieldMap={fields}
        images={images.files}
        {...(han ? { han } : {})}
        onWarnings={onWarnings}
        toolbar={(zoom) => (
          <ErrorBoundary region="the toolbar" id="toolbar">
          <DocToolbar
            title={title}
            doc={doc}
            view={view}
            design={design}
            images={images}
            qr={qr}
            zoom={zoom}
            onBack={() => onNavigate("home")}
            onIssue={() => setIssuing(true)}
            onNavigate={onNavigate}
            onNotice={setNotice}
            sheetOpen={sheetOpen}
            onToggleSheet={toggleSheet}
          />
          </ErrorBoundary>
        )}
        overlay={(layout) => (
          <>
            <PageEditor
              documentId={documentId}
              layout={layout}
              fieldMap={fields}
              currency={doc.currency}
              language={doc.language}
              editable={editable}
              {...(focusRequest ? { focusRequest } : {})}
              onLineFocus={setFocusedLine}
              onFocusField={onFocusField}
            />
            {editable ? (
              <LineTools
                documentId={documentId}
                view={view}
                layout={layout}
                focusedLine={focusedLine}
                onAdding={(line) =>
                  setFocusRequest((old) => ({
                    kind: "newLine",
                    id: `lines.${line.id}.title`,
                    nonce: (old?.nonce ?? 0) + 1,
                    newLine: { after: line.after, value: line.title, ...(line.at ? { at: line.at } : {}) },
                  }))
                }
                onAddFailed={(lineId) =>
                  setFocusRequest((old) => ({ kind: "close", id: `lines.${lineId}.title`, nonce: (old?.nonce ?? 0) + 1 }))
                }
              />
            ) : null}
          </>
        )}
      />
      )}
      </ErrorBoundary>
      {sheetOpen ? (
        <ErrorBoundary region="the sheet" id="sheet">
          <Suspense fallback={<section className="sheet" aria-busy="true" />}>
            <LineSheet documentId={documentId} view={view} editable={editable} />
          </Suspense>
        </ErrorBoundary>
      ) : null}
      <aside className="doc-side" aria-label="Document details and design">
        <SideTabs tab={tab} onChange={chooseTab} />
        {notice || qrFailed ? (
          <p className="side-notice" role="status">
            {notice ?? qrFailed}
          </p>
        ) : null}
        {warnings.length > 0 ? (
          <section className="side-section side-warn" role="status">
            <h2>Check the page</h2>
            <ul>
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {tab === "design" ? (
          <div role="tabpanel" id="side-design" aria-labelledby="side-tab-design">
            <ErrorBoundary region="the design" id="design">
              <Suspense fallback={<div className="design-panel" aria-busy="true" />}>
                <DesignPanel doc={doc} design={design} editable={editable} preview={preview} />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : (
        <div role="tabpanel" id="side-details" aria-labelledby="side-tab-details">
        {editable && closed.length > 0 ? (
          <ErrorBoundary region="the list of fields to add" id="add-fields">
            <AddToPage
              closed={closed}
              onAdd={(id) => {
                setAdding(id);
                setFocusRequest((old) => ({ kind: "field", id, nonce: (old?.nonce ?? 0) + 1 }));
              }}
            />
          </ErrorBoundary>
        ) : null}
        <ErrorBoundary region="the document's details" id="details">
          <DetailsPanel doc={doc} editable={editable} />
        </ErrorBoundary>
        <ErrorBoundary region="the annexes" id="annexes">
          <AnnexPanel documentId={documentId} annexes={doc.annexes} editable={editable} />
        </ErrorBoundary>
        <ErrorBoundary region="the payments" id="payments">
          <PaymentsPanel view={view} />
        </ErrorBoundary>
        </div>
        )}
      </aside>
      {issuing && doc.status === "draft" ? (
        <ErrorBoundary region="the issue dialog" id="issue">
        <IssueDialog
          documentId={documentId}
          kind={doc.kind}
          businessId={doc.businessId}
          numberingCode={undefined}
          onClose={() => setIssuing(false)}
          onIssued={(n) => setNotice(`Issued as ${n}. Its PDF is stored; it can no longer be changed.`)}
        />
        </ErrorBoundary>
      ) : null}
    </div>
  );
}

/** The side panel's two tabs: arrow keys move between them (the tabs pattern). */
function SideTabs({ tab, onChange }: { tab: SideTab; onChange: (t: SideTab) => void }) {
  const tabs: Array<[SideTab, string]> = [
    ["details", "Details"],
    ["design", "Design"],
  ];
  return (
    <div
      className="side-tabs"
      role="tablist"
      aria-label="Side panel"
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const next = tab === "details" ? "design" : "details";
        onChange(next);
        document.getElementById(`side-tab-${next}`)?.focus();
      }}
    >
      {tabs.map(([id, label]) => (
        <button
          key={id}
          id={`side-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={`side-${id}`}
          tabIndex={tab === id ? 0 : -1}
          className="side-tab"
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function DocToolbar({
  title,
  doc,
  view,
  design,
  images,
  qr,
  zoom,
  onBack,
  onIssue,
  onNavigate,
  onNotice,
  sheetOpen,
  onToggleSheet,
}: {
  title: string;
  doc: Document;
  view: DocumentView;
  design: Design;
  images: PageImages;
  qr: ViewOptions["qr"];
  zoom: ZoomControls;
  onBack: () => void;
  onIssue: () => void;
  onNavigate: (to: string) => void;
  onNotice: (n: string) => void;
  sheetOpen: boolean;
  onToggleSheet: () => void;
}) {
  const run = useCommand();
  const history = useQuery({ type: "history" });
  const engine = useEngine();
  const renderer = useRenderClient();
  const [exporting, setExporting] = useState(false);
  const [packing, setPacking] = useState(false);
  const percent = Math.round(zoom.scale * 100);

  // With annexes: appended to the document's pages, or as a file of their own.
  const [mode, setMode] = useState<"merged" | "separate">("merged");
  const exportPdf = async () => {
    setExporting(true);
    try {
      const annexes = await Promise.all(
        doc.annexes.map(async (a) => {
          const stored = await engine.readAsset(a.assetHash);
          if (!stored) throw new Error(`the file of the annex “${a.title}” is not in this library`);
          return { title: a.title, fileName: stored.originalName ?? `${a.title || "annex"}.pdf`, bytes: new Uint8Array(stored.bytes) };
        }),
      );
      let source: ExportRequest["source"];
      let baseName: string;
      if (doc.status === "issued") {
        // The PDF that was issued — the very pages that were sent.
        const stored = view.issuedPdf ? await engine.readAsset(view.issuedPdf) : null;
        if (!stored) throw new Error("the issued PDF is not in this library");
        source = { kind: "issued", sent: new Uint8Array(stored.bytes) };
        baseName = doc.number;
      } else {
        source = {
          kind: "draft",
          design,
          data: recordView(doc, view.totals, { mode: "print", images: images.paths, ...(qr ? { qr } : {}) }).data,
          images: images.files,
        };
        baseName = `${doc.kind === "creditNote" ? "credit-note" : "invoice"}-draft-${doc.issueDate}`;
      }
      const files = await renderer.files({ source, annexes, language: doc.language, mode, baseName });
      for (const f of files) saveFile(new Blob([f.bytes as BlobPart], { type: "application/pdf" }), f.fileName);
    } catch (err) {
      onNotice(`The PDF could not be made: ${err instanceof Error ? err.message : String(err)}. Try again; if it fails again, remove the annex it names and attach it anew.`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <header className="doc-toolbar">
      <button type="button" className="btn btn-quiet" onClick={onBack} aria-label="Back to documents">
        ← Documents
      </button>
      <h1 className="doc-title">{title}</h1>
      <div className="toolbar-group" role="group" aria-label="History">
        <button type="button" className="btn btn-quiet" disabled={!history?.canUndo} onClick={() => void run({ type: "undo" })} title="Undo (Ctrl/Cmd+Z)">
          Undo
        </button>
        <button type="button" className="btn btn-quiet" disabled={!history?.canRedo} onClick={() => void run({ type: "redo" })} title="Redo (Shift+Ctrl/Cmd+Z)">
          Redo
        </button>
      </div>
      <div className="toolbar-group" role="group" aria-label="Zoom">
        <select
          aria-label="Zoom"
          value={zoom.zoom.mode === "scale" ? String(percent) : zoom.zoom.mode}
          onChange={(e) => {
            const v = e.target.value;
            zoom.setZoom(v === "fitWidth" || v === "fitPage" ? { mode: v } : { mode: "scale", scale: Number(v) / 100 });
          }}
        >
          <option value="fitWidth">Fit width ({zoom.zoom.mode === "fitWidth" ? `${percent}%` : "…"})</option>
          <option value="fitPage">Fit page ({zoom.zoom.mode === "fitPage" ? `${percent}%` : "…"})</option>
          {ZOOM_STEPS.map((s) => (
            <option key={s} value={String(Math.round(s * 100))}>
              {Math.round(s * 100)}%
            </option>
          ))}
          {zoom.zoom.mode === "scale" && !ZOOM_STEPS.some((s) => Math.round(s * 100) === percent) ? (
            <option value={String(percent)}>{percent}%</option>
          ) : null}
        </select>
        {zoom.pages > 0 ? (
          <span className="toolbar-meta" aria-live="polite">
            Page <CurrentPage zoom={zoom} /> of {zoom.pages}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        className="btn btn-quiet"
        aria-pressed={sheetOpen}
        title="The lines as a sheet, beside the page"
        onClick={onToggleSheet}
      >
        Sheet
      </button>
      <div className="toolbar-spacer" />
      {doc.annexes.length > 0 ? (
        <select aria-label="Annexes in the PDF" value={mode} onChange={(e) => setMode(e.target.value as "merged" | "separate")}>
          <option value="merged">Annexes appended</option>
          <option value="separate">Annexes as a second file</option>
        </select>
      ) : null}
      <button type="button" className="btn" disabled={exporting} onClick={() => void exportPdf()}>
        {exporting ? "Making PDF…" : "Download PDF"}
      </button>
      {doc.status === "draft" ? (
        <>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => void run({ type: "deleteDraft", id: doc.id }).then((r) => r.ok && onNavigate("home"))}
          >
            Delete draft
          </button>
          <button type="button" className="btn btn-primary" onClick={onIssue}>
            Issue…
          </button>
        </>
      ) : doc.kind === "invoice" ? (
        <button
          type="button"
          className="btn"
          onClick={() =>
            void run({ type: "createCreditNote", invoiceId: doc.id, id: crypto.randomUUID() }).then(
              (r) => r.ok && onNavigate(`doc/${String(r.value)}`),
            )
          }
        >
          Correct with a credit note
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-quiet"
        onClick={() => void run({ type: "duplicateDocument", id: doc.id, newId: crypto.randomUUID() }).then((r) => r.ok && onNavigate(`doc/${String(r.value)}`))}
      >
        Duplicate
      </button>
      <button
        type="button"
        className="btn btn-quiet"
        disabled={packing}
        title="Save this document, its payments and its files as one .invoice file, to carry it to another library"
        onClick={() => {
          setPacking(true);
          void run({ type: "exportDocument", id: doc.id })
            .then((r) => {
              if (r.ok) saveFile(r.value as Blob, `${doc.status === "issued" ? doc.number : `draft-${doc.issueDate}`}.invoice`);
              else onNotice(`The .invoice file could not be made: ${r.error.message}. Try again; the document is unchanged.`);
            })
            .finally(() => setPacking(false));
        }}
      >
        {packing ? "Exporting…" : "Export .invoice"}
      </button>
    </header>
  );
}

function DetailsPanel({ doc, editable }: { doc: Document; editable: boolean }) {
  const run = useCommand();
  const library = useQuery({ type: "directory" });
  const set = (path: string[], value: unknown) =>
    void run({ type: "editDocument", id: doc.id, edit: { op: "set", path, value: value as never } });
  const clients = [...(library?.clients ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="side-section" aria-labelledby="details-heading">
      <h2 id="details-heading">Document</h2>
      <label className="field">
        <span>Client</span>
        <select
          disabled={!editable}
          value={doc.buyer?.clientId ?? ""}
          onChange={(e) => void run({ type: "editDocument", id: doc.id, edit: { op: "linkClient", clientId: e.target.value || null } })}
        >
          <option value="">{doc.buyer?.name ? `${doc.buyer.name} (not saved)` : "No client"}</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name || "Unnamed client"}
            </option>
          ))}
        </select>
      </label>
      <div className="field-row">
        <label className="field">
          <span>Currency</span>
          <select disabled={!editable} value={doc.currency} onChange={(e) => set(["currency"], e.target.value as CurrencyCode)}>
            {CURRENCY_CODES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Language</span>
          <select disabled={!editable} value={doc.language} onChange={(e) => set(["language"], e.target.value)}>
            <option value="en">English</option>
            <option value="fr">Français</option>
          </select>
        </label>
      </div>
      {editable ? <DiscountField doc={doc} /> : null}
      {editable ? (
        <label className="check">
          <input type="checkbox" checked={doc.showTax === true} onChange={(e) => set(["showTax"], e.target.checked ? true : undefined)} />
          <span>Always show the tax column</span>
        </label>
      ) : null}
    </section>
  );
}

function DiscountField({ doc }: { doc: Document }) {
  const run = useCommand();
  const kind = doc.discount?.kind ?? "none";
  const set = (value: unknown) => void run({ type: "editDocument", id: doc.id, edit: { op: "set", path: ["discount"], value: value as never } });
  return (
    <div className="field-row">
      <label className="field">
        <span>Discount</span>
        <select
          value={kind}
          onChange={(e) =>
            set(e.target.value === "none" ? undefined : e.target.value === "percent" ? { kind: "percent", rate: "10" } : { kind: "fixed", amount: 0 })
          }
        >
          <option value="none">None</option>
          <option value="percent">Percentage</option>
          <option value="fixed">Fixed amount</option>
        </select>
      </label>
      {doc.discount ? <p className="field-hint">Edit its value on the page, in the totals.</p> : null}
    </div>
  );
}

function PaymentsPanel({ view }: { view: DocumentView }) {
  const run = useCommand();
  const doc = view.document;
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  if (doc.kind === "creditNote") return null;
  const parsed = parseAmount(amount, doc.currency);
  return (
    <section className="side-section" aria-labelledby="payments-heading">
      <h2 id="payments-heading">Payments</h2>
      <p className="side-figures">
        <span>Total {formatMoney(view.totals.total, doc.currency)}</span>
        <span>Paid {formatMoney(view.totals.paid, doc.currency)}</span>
        <strong>Due {formatMoney(view.totals.balanceDue, doc.currency)}</strong>
      </p>
      {view.payments.length > 0 ? (
        <ul className="payment-list">
          {view.payments.map((p) => (
            <li key={p.id}>
              <span>{formatDate(p.date, "en")}</span>
              <span>{formatMoney(p.amount, doc.currency)}</span>
              <button type="button" className="btn-icon" aria-label={`Delete the payment of ${formatMoney(p.amount, doc.currency)}`} onClick={() => void run({ type: "deletePayment", id: p.id })}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="field-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed === undefined || parsed === 0) return;
          void run({ type: "recordPayment", documentId: doc.id, amount: parsed, date, id: crypto.randomUUID() }).then((r) => r.ok && setAmount(""));
        }}
      >
        <label className="field">
          <span>Amount</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={amount !== "" && parsed === undefined} />
        </label>
        <label className="field">
          <span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button type="submit" className="btn" disabled={parsed === undefined || parsed === 0}>
          Record
        </button>
      </form>
    </section>
  );
}

/** "Page 3": alone in re-rendering as the reader scrolls. */
function CurrentPage({ zoom }: { zoom: ZoomControls }) {
  return <>{useCurrentPage(zoom.currentPage)}</>;
}

const ADD_GROUPS: Array<{ group: ClosedField["group"]; heading: string }> = [
  { group: "meta", heading: "Dates and terms" },
  { group: "buyer", heading: "Client" },
  { group: "seller", heading: "Your details" },
  { group: "text", heading: "Text" },
];

/**
 * The empty optional fields the page leaves out — it prints only what the
 * PDF prints — each a button that adds it to the page and opens it there.
 */
function AddToPage({ closed, onAdd }: { closed: ClosedField[]; onAdd: (id: string) => void }) {
  return (
    <section className="side-section" aria-labelledby="add-heading">
      <h2 id="add-heading">Add to the page</h2>
      {ADD_GROUPS.map(({ group, heading }) => {
        const here = closed.filter((c) => c.group === group);
        if (here.length === 0) return null;
        return (
          <div key={group} className="add-group" role="group" aria-label={heading}>
            <span className="add-heading">{heading}</span>
            <div className="add-list">
              {here.map((c) => (
                <button key={c.id} type="button" className="add-chip" onClick={() => onAdd(c.id)}>
                  <span aria-hidden="true">+ </span>
                  {fieldName(c.id)}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** A field's name in the "Add to the page" list: the screen reader's, without its party (the group says it). */
function fieldName(id: string): string {
  const name = describe(id).replace(/^(Client|Your) /, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}
