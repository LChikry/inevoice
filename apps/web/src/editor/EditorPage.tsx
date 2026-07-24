import { htmlVariants, SLOT_ORDER, tokens } from "@invoice-maker/templates";
import { navigate } from "../router";
import { AnnexPanel } from "./AnnexPanel";
import { TopBar } from "./TopBar";
import { EDITOR_NOT_FOUND, useInvoiceEditor } from "./useInvoiceEditor";

const { page } = tokens;

export function EditorPage({ invoiceId }: { invoiceId: string }) {
  const api = useInvoiceEditor(invoiceId);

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
            className="a4-page"
            style={{
              width: `${page.width}pt`,
              minHeight: `${page.height}pt`,
              padding: `${page.margin.top}pt ${page.margin.right}pt ${page.margin.bottom}pt ${page.margin.left}pt`,
            }}
          >
            {SLOT_ORDER.map((slot) => {
              const variantId = api.invoice.slots[slot];
              const Variant = htmlVariants[variantId];
              if (!Variant) return null;
              return <Variant key={slot} api={api} />;
            })}
          </div>
        </div>
        <AnnexPanel api={api} />
      </div>
    </div>
  );
}
