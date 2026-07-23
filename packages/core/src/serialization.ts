import type { Attachment, Invoice } from "./types";

export interface AttachmentJSON {
  id: string;
  letter: string;
  title: string;
  fileName: string;
  dataBase64: string;
}

export interface InvoiceJSON extends Omit<Invoice, "attachments"> {
  attachments: AttachmentJSON[];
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

async function attachmentToJSON(a: Attachment): Promise<AttachmentJSON> {
  const bytes = new Uint8Array(await a.data.arrayBuffer());
  return {
    id: a.id,
    letter: a.letter,
    title: a.title,
    fileName: a.fileName,
    dataBase64: bytesToBase64(bytes),
  };
}

function attachmentFromJSON(a: AttachmentJSON): Attachment {
  return {
    id: a.id,
    letter: a.letter,
    title: a.title,
    fileName: a.fileName,
    data: new Blob([base64ToBytes(a.dataBase64).buffer as ArrayBuffer], {
      type: "application/pdf",
    }),
  };
}

export async function invoiceToJSON(inv: Invoice): Promise<InvoiceJSON> {
  const { attachments, ...rest } = inv;
  return {
    ...rest,
    attachments: await Promise.all(attachments.map(attachmentToJSON)),
  };
}

/**
 * Parse + migrate an exported invoice. Migrations run forward from the
 * payload's schemaVersion; unknown (newer) versions are rejected.
 */
export function invoiceFromJSON(json: unknown): Invoice {
  if (typeof json !== "object" || json === null) {
    throw new Error("Invalid invoice JSON: not an object");
  }
  const version = (json as { schemaVersion?: unknown }).schemaVersion;
  if (version !== 1) {
    throw new Error(`Unsupported invoice schemaVersion: ${String(version)}`);
  }
  const parsed = json as InvoiceJSON;
  return { ...parsed, attachments: parsed.attachments.map(attachmentFromJSON) };
}
