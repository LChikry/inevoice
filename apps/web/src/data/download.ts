/**
 * The browser download adapter — the only place that knows about object URLs
 * and synthetic anchor clicks. Keeping it here is what lets the export commands
 * stay ordinary async functions and the codec stay DOM-free.
 */

/**
 * Chrome starts the download asynchronously after `click()`, so revoking the
 * URL in the same tick can cancel it. One frame is enough, and the URL is
 * always revoked — leaking one per export would pin the whole Blob in memory.
 */
const REVOKE_DELAY_MS = 1_000;

/** Space consecutive downloads out; browsers drop bursts from one gesture. */
const STAGGER_MS = 300;

function triggerDownload(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

export function downloadText(fileName: string, text: string, type = "application/json"): void {
  triggerDownload(fileName, new Blob([text], { type }));
}

export function downloadBytes(fileName: string, bytes: Uint8Array, type = "application/pdf"): void {
  triggerDownload(fileName, new Blob([bytes.buffer as ArrayBuffer], { type }));
}

/** Download several files from one user gesture, spaced so none is dropped. */
export async function downloadAllBytes(
  files: ReadonlyArray<{ fileName: string; bytes: Uint8Array }>,
  type = "application/pdf",
): Promise<void> {
  for (const [i, file] of files.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, STAGGER_MS));
    downloadBytes(file.fileName, file.bytes, type);
  }
}
