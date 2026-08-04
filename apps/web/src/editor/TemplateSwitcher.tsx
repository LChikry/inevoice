import { useEffect, useRef, useState } from "react";
import { newId, type SlotName, type Template, type VariantId } from "@invoice-maker/core";
import {
  VARIANTS_BY_SLOT,
  VARIANT_LABELS,
  type EditorApi,
} from "@invoice-maker/templates";
import { storage } from "../data/storage";

const SWITCHABLE: SlotName[] = ["header", "parties"];
const SLOT_TITLE: Record<string, string> = { header: "Header", parties: "Parties" };

/** Built-in presets seeded when the template store is empty. */
const BUILTINS: Array<Omit<Template, "id">> = [
  {
    name: "Classic",
    slots: {
      header: "header/A",
      parties: "parties/A",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    },
  },
  {
    name: "Columns",
    slots: {
      header: "header/B",
      parties: "parties/B",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    },
  },
];

export function TemplateSwitcher({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const [open, setOpen] = useState(false);
  const [presets, setPresets] = useState<Template[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  const loadPresets = async () => {
    let list = await storage.listTemplates();
    if (list.length === 0) {
      list = BUILTINS.map((b) => ({ ...b, id: newId() }));
      for (const t of list) await storage.putTemplate(t);
    }
    setPresets(list);
  };

  useEffect(() => {
    void loadPresets();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const setVariant = (slot: SlotName, variant: VariantId) =>
    api.patch({ slots: { ...invoice.slots, [slot]: variant } });

  const applyPreset = (t: Template) => {
    api.patch({ slots: { ...t.slots } });
    setOpen(false);
  };

  const savePreset = async () => {
    const name = prompt("Name this template preset:");
    if (!name?.trim()) return;
    const t: Template = { id: newId(), name: name.trim(), slots: { ...invoice.slots } };
    await storage.putTemplate(t);
    await loadPresets();
  };

  const deletePreset = async (id: string) => {
    await storage.deleteTemplate(id);
    await loadPresets();
  };

  return (
    <div ref={rootRef} className="topbar-picker">
      <button
        type="button"
        className="topbar-btn"
        disabled={locked}
        onClick={() => setOpen((v) => !v)}
      >
        Template ▾
      </button>
      {open && (
        <div className="topbar-dropdown template-menu">
          {SWITCHABLE.map((slot) => (
            <div key={slot} className="tmpl-slot">
              <div className="tmpl-slot-title">{SLOT_TITLE[slot]}</div>
              <div className="tmpl-variants">
                {VARIANTS_BY_SLOT[slot].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`tmpl-variant ${invoice.slots[slot] === v ? "active" : ""}`}
                    onClick={() => setVariant(slot, v)}
                  >
                    {VARIANT_LABELS[v]}
                  </button>
                ))}
              </div>
            </div>
          ))}

          <div className="tmpl-divider" />
          <div className="tmpl-slot-title">Presets</div>
          {presets.map((t) => (
            <div key={t.id} className="tmpl-preset">
              <button type="button" className="tmpl-preset-apply" onClick={() => applyPreset(t)}>
                {t.name}
              </button>
              <button
                type="button"
                className="tmpl-preset-del"
                title="Delete preset"
                onClick={() => void deletePreset(t.id)}
              >
                ✕
              </button>
            </div>
          ))}
          <button type="button" className="tmpl-save" onClick={() => void savePreset()}>
            + Save current as preset
          </button>
        </div>
      )}
    </div>
  );
}
