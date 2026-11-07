import { useEffect, useRef, useState } from "react";
import { useCommand, useQuery } from "../engine";
import { TextInput } from "../fields";

/**
 * **Issue** (M2, PV3): the one irreversible step, so it asks once — and says
 * exactly what will happen: the number the document will get, what stops
 * it (each problem named, the numbering code typed right here if it is
 * missing), and what to confirm (warnings, which may be overridden).
 */
export function IssueDialog({
  documentId,
  kind,
  businessId,
  numberingCode,
  onClose,
  onIssued,
}: {
  documentId: string;
  kind: "invoice" | "creditNote";
  businessId: string;
  numberingCode: string | undefined;
  onClose: () => void;
  onIssued: (number: string) => void;
}) {
  const preview = useQuery({ type: "issuePreview", id: documentId });
  const run = useCommand({ ownsErrors: true });
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const [code, setCode] = useState(numberingCode ?? "");

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const issue = async () => {
    setState({ busy: true });
    const r = await run({ type: "issue", id: documentId, acceptWarnings: true });
    if (r.ok) {
      onIssued(String(r.value));
      onClose();
    } else {
      setState({ busy: false, error: r.error.problems?.map((p) => p.message).join(" ") || r.error.message });
    }
  };

  const errors = preview && !preview.ok ? preview.errors : [];
  const warnings = preview?.ok ? preview.warnings : [];
  const needsCode = errors.some((e) => e.path === "business.numbering.code");

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="issue-title" onClose={onClose} onCancel={onClose}>
      <h2 id="issue-title">{kind === "creditNote" ? "Issue this credit note?" : "Issue this invoice?"}</h2>
      {preview === undefined ? (
        <p>Checking…</p>
      ) : preview === null ? (
        <p>This document cannot be issued: it is not a draft.</p>
      ) : preview.ok ? (
        <>
          <p className="dialog-lead">
            It will be numbered <strong className="issue-number">{preview.number}</strong>, its PDF stored, and it can no
            longer be changed or deleted
            {kind === "creditNote" ? "." : " — only corrected by a credit note."}
          </p>
          {warnings.length > 0 ? (
            <div className="dialog-warn" role="status">
              <p>Check before issuing:</p>
              <ul>
                {warnings.map((w) => (
                  <li key={w.path}>{w.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : (
        <div className="dialog-problems" role="alert">
          <p>Before it can be issued:</p>
          <ul>
            {errors.map((e) => (
              <li key={e.path + e.message}>{e.message}</li>
            ))}
          </ul>
          {needsCode ? (
            <label className="field">
              <span>Numbering code (A–Z, 0–9; the ACME in ACME-26-0001)</span>
              <TextInput
                value={code}
                autoFocus
                onValue={(v) => {
                  const next = v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
                  setCode(next);
                  void run({
                    type: "editBusiness",
                    id: businessId,
                    edit: { op: "set", path: ["numbering", "code"], value: next || undefined },
                  }).then((r) => {
                    if (!r.ok) setState({ busy: false, error: `The numbering code could not be saved: ${r.error.message}` });
                  });
                }}
              />
            </label>
          ) : null}
        </div>
      )}
      {state.error ? (
        <p className="dialog-problems" role="alert">
          {state.error}
        </p>
      ) : null}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          autoFocus={preview?.ok === true}
          disabled={!preview?.ok || state.busy}
          onClick={() => void issue()}
        >
          {state.busy ? "Issuing…" : warnings.length > 0 ? "Issue anyway" : "Issue"}
        </button>
      </div>
    </dialog>
  );
}
