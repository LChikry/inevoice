import { htmlVariants, SLOT_ORDER, tokens } from "@invoice-maker/templates";
import { AnnexPanel } from "./AnnexPanel";
import { TopBar } from "./TopBar";
import { useInvoiceEditor } from "./useInvoiceEditor";

const { page } = tokens;

export function EditorPage() {
  const api = useInvoiceEditor();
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
