import { coerceSlots, formatIssues, InvoiceJSONSchema, schemaVersionProblem } from "./schema";
import type { Annex, Invoice, PortableInvoice, SlotName } from "./types";

/**
 * The wire format: one invoice as plain JSON.
 *
 * **Storage and wire are different concerns, and they disagree on purpose.**
 * On disk an annex's bytes live apart from the invoice row, so that saving an
 * invoice never rewrites a PDF. In a file they are embedded as base64, because
 * a single `.json` has to be the whole invoice — portable to another machine
 * with nothing else alongside it. `sizeBytes` is not written at all: it is a
 * fact about the bytes, so it is recomputed from them on the way in rather than
 * trusted from the file.
 */

export interface AnnexJSON {
  id: string;
  title: string;
  fileName: string;
  dataBase64: string;
}

export interface InvoiceJSON extends Omit<Invoice, "annexes"> {
  annexes: AnnexJSON[];
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Embed an invoice's annex bytes into its JSON form. Throws when the bytes of
 * a listed annex were not supplied — an export missing a PDF it cites would
 * look complete and not be.
 */
export async function invoiceToJSON({ invoice, annexBytes }: PortableInvoice): Promise<InvoiceJSON> {
  const { annexes, ...rest } = invoice;
  return {
    ...rest,
    annexes: await Promise.all(
      annexes.map(async (a) => {
        const data = annexBytes.get(a.id);
        if (!data) throw new Error(`Annex "${a.title || a.fileName}" has no PDF to export.`);
        return {
          id: a.id,
          title: a.title,
          fileName: a.fileName,
          dataBase64: bytesToBase64(new Uint8Array(await data.arrayBuffer())),
        };
      }),
    ),
  };
}

export interface ParsedInvoice extends PortableInvoice {
  /** Slots whose variant id was unknown and fell back to the default. */
  coercedSlots: SlotName[];
}

/**
 * Validate an exported invoice and rebuild the runtime record plus its annex
 * bytes. Any other schema version is rejected by name; so is any structurally
 * invalid payload. Returns what had to be coerced so the caller can report it.
 */
export function parseInvoiceJSON(json: unknown): ParsedInvoice {
  const versionProblem = schemaVersionProblem(json);
  if (versionProblem) throw new Error(versionProblem);

  const result = InvoiceJSONSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`Invalid invoice JSON — ${formatIssues(result.error)}`);
  }
  const parsed = result.data;
  const { slots, coerced } = coerceSlots(parsed.slots);

  const annexBytes = new Map<string, Blob>();
  const annexes: Annex[] = parsed.annexes.map((a) => {
    const data = new Blob([base64ToBytes(a.dataBase64).buffer as ArrayBuffer], {
      type: "application/pdf",
    });
    annexBytes.set(a.id, data);
    return { id: a.id, title: a.title, fileName: a.fileName, sizeBytes: data.size };
  });

  return {
    invoice: { ...parsed, slots, annexes },
    annexBytes,
    coercedSlots: coerced,
  };
}
