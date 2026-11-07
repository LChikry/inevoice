/**
 * Hands a file to the user to save, as a download. (On desktop, DT3 can
 * replace this with a native save dialog.)
 */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // The download has its own copy once started; a click is enough time.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
