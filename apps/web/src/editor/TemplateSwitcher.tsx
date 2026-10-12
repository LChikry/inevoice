import { useEffect, useRef, useState } from "react";
import {
  BUILT_IN_PRESETS,
  newId,
  SLOT_ORDER,
  type SlotName,
  type Template,
  type VariantId,
} from "@invoice-maker/core";
import { VARIANTS_BY_SLOT, VARIANT_LABELS, type EditorApi } from "@invoice-maker/templates";
import { deleteTemplate, saveTemplate, useTemplates } from "../data";
import { useUi } from "../ui/Dialogs";

const SLOT_TITLE: Record<SlotName, string> = {
  header: "Header",
  parties: "Parties",
  items: "Items",
  totals: "Totals",
  footer: "Footer",
};

/**
 * Only slots with something to switch between. Derived rather than hardcoded,
 * so adding a second items/totals/footer variant shows up in the menu on its
 * own instead of being silently unreachable.
 */
const SWITCHABLE: SlotName[] = SLOT_ORDER.filter(
  (slot) => (VARIANTS_BY_SLOT[slot]?.length ?? 0) > 1,
);

export function TemplateSwitcher({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const [open, setOpen] = useState(false);
  const { templates: saved } = useTemplates();
  const rootRef = useRef<HTMLDivElement>(null);
  const ui = useUi();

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

  const applyPreset = (slots: Template["slots"]) => {
    api.patch({ slots: { ...slots } });
    setOpen(false);
  };

  const savePreset = async () => {
    const name = await ui.prompt({
      title: "Save template preset",
      label: "Name",
      placeholder: "My layout",
      confirmLabel: "Save",
    });
    if (!name?.trim()) return;
    await saveTemplate({ id: newId(), name: name.trim(), slots: { ...invoice.slots } });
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
          {/* Built-ins are code, not records: always present, nothing to delete. */}
          {BUILT_IN_PRESETS.map((preset) => (
            <div key={preset.name} className="tmpl-preset">
              <button
                type="button"
                className="tmpl-preset-apply"
                onClick={() => applyPreset(preset.slots)}
              >
                {preset.name}
              </button>
            </div>
          ))}
          {saved.map((t) => (
            <div key={t.id} className="tmpl-preset">
              <button
                type="button"
                className="tmpl-preset-apply"
                onClick={() => applyPreset(t.slots)}
              >
                {t.name}
              </button>
              <button
                type="button"
                className="tmpl-preset-del"
                title="Delete preset"
                onClick={() => void deleteTemplate(t.id)}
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
