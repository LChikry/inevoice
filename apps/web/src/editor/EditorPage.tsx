import { DEFAULT_SLOTS, SLOT_ORDER } from "@invoice-maker/core";
import { htmlVariants, tokens } from "@invoice-maker/templates";
import { navigate } from "../router";
import { AnnexPanel } from "./AnnexPanel";
import { TopBar } from "./TopBar";
import { usePagination } from "./usePagination";
import { EDITOR_NOT_FOUND, useInvoiceEditor } from "./useInvoiceEditor";

const { page, ptToPx } = tokens;

export function EditorPage({ invoiceId }: { invoiceId: string }) {
  const api = useInvoiceEditor(invoiceId);
  const invoice = api && api !== EDITOR_NOT_FOUND ? api.invoice : undefined;
  // The sheet is styled in pt; the hook's fallback measures the DOM, which
  // answers in px.
  const { pages, ref: sheetRef } = usePagination(invoice, ptToPx(page.height));

  if (api === EDITOR_NOT_FOUND) {
    return (
      <div className="loading">
        Invoice not found.{" "}
        <button className="link-btn" onClick={() => navigate({ name: "home" })}>
          Back to home
        </button>
      </div>
    );
  }
  if (!api) return <div className="loading">Loading…</div>;

  return (
    <div className="editor-root">
      <TopBar api={api} />
      <div className="editor-body">
        <div className="canvas">
          <div
            ref={sheetRef}
            className="a4-page"
            style={{
              width: `${page.width}pt`,
              minHeight: `${page.height * pages}pt`,
              padding: `${page.margin.top}pt ${page.margin.right}pt ${page.margin.bottom}pt ${page.margin.left}pt`,
            }}
          >
            {SLOT_ORDER.map((slot) => {
              // Fall back rather than render nothing (F8): an unrecognised id
              // used to drop the whole slot silently.
              const Variant =
                htmlVariants[api.invoice.slots[slot]] ?? htmlVariants[DEFAULT_SLOTS[slot]];
              return <Variant key={slot} api={api} />;
            })}

            {Array.from({ length: pages - 1 }, (_, i) => (
              <div
                key={i}
                data-page-overlay="true"
                className="page-break"
                style={{ top: `${page.height * (i + 1)}pt` }}
              >
                <span className="page-break-label">Page {i + 2}</span>
              </div>
            ))}
          </div>
        </div>
        <AnnexPanel api={api} />
      </div>
    </div>
  );
}
