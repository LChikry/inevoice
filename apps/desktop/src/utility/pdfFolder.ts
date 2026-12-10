import type { IssuedDocument } from "@inevoice/core";
import type { StoragePort } from "@inevoice/storage";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The issued-PDF folder (PLAN DT2): a copy of each issued document's PDF as
 * sent, in a folder the user chose, by fiscal year —
 * `<folder>/2026/KESTREL-26-0001.pdf`. The library keeps the PDF itself;
 * this is the copy the user files, mails or hands to an accountant.
 *
 * - **It never writes over a file.** A file of the right name and the
 *   PDF's size is taken to be this PDF (nothing is read back); a name held
 *   by another file gets " (2)", " (3)"… Each file is written under a
 *   temporary name and renamed, so the folder never shows half a PDF.
 * - **It catches up.** `sync()` with no ids looks at every issued document
 *   (a stat each; bytes are read only for a file to write): when a folder
 *   is chosen, at start, and after a write failed — so a folder that was
 *   away (an unplugged drive) is filled in once it is back.
 * - **A failure is said, not thrown**: `problem` holds what to tell the
 *   user, and the next sync tries again.
 */
export interface PdfFolderState {
  path: string | null;
  /** Why the last write failed, in the words the user is shown. */
  problem?: string;
  /** The last file written, relative to the folder. */
  last?: string;
}

export class PdfFolder {
  private state: PdfFolderState = { path: null };
  private running: Promise<void> = Promise.resolve();
  private failed = false;

  constructor(
    private readonly options: {
      storage: () => StoragePort | undefined;
      onState: (state: PdfFolderState) => void;
      log: (message: string) => void;
    },
  ) {}

  get current(): PdfFolderState {
    return this.state;
  }

  /** The folder chosen (absolute), or null to stop; a new folder is filled with every issued PDF. */
  setFolder(path: string | null): Promise<void> {
    this.state = { path };
    this.failed = false;
    this.options.onState(this.state);
    return path === null ? this.running : this.sync();
  }

  /**
   * Writes the PDFs of `ids` (documents just issued), or of every issued
   * document, that the folder lacks. One sync at a time, in call order.
   * After a failure, any call looks at every issued document again.
   */
  sync(ids?: readonly string[]): Promise<void> {
    const all = ids === undefined || this.failed;
    const run = this.running.then(() => this.run(all ? undefined : ids));
    this.running = run.catch(() => undefined);
    return this.running;
  }

  private async run(ids: readonly string[] | undefined): Promise<void> {
    const folder = this.state.path;
    const storage = this.options.storage();
    if (folder === null || !storage) return;
    let last: string | undefined;
    let current = "";
    try {
      const docs: IssuedDocument[] = [];
      if (ids === undefined) {
        for (const d of await storage.listDocuments({ status: "issued" })) if (d.status === "issued") docs.push(d);
      } else {
        for (const id of ids) {
          const d = await storage.get("documents", id);
          if (d?.status === "issued") docs.push(d);
        }
      }
      if (!existsSync(folder)) throw Object.assign(new Error("The folder is not there"), { code: "ENOENT" });
      for (const doc of docs) {
        current = doc.number;
        const written = await this.write(storage, folder, doc);
        if (written) last = written;
      }
      const recovered = this.failed || this.state.problem !== undefined;
      this.failed = false;
      if (this.state.path === folder && (recovered || last !== undefined)) {
        this.state = { path: folder, ...(last ? { last } : this.state.last ? { last: this.state.last } : {}) };
        this.options.onState(this.state);
      }
    } catch (err) {
      this.failed = true;
      const problem = describe(err, folder, current);
      this.options.log(`issued-PDF folder: ${problem} (${err instanceof Error ? err.message : String(err)})`);
      if (this.state.path === folder) {
        this.state = { ...this.state, problem };
        this.options.onState(this.state);
      }
    }
  }

  /** Writes `doc`'s PDF unless the folder has it; returns the file written, relative to the folder. */
  private async write(storage: StoragePort, folder: string, doc: IssuedDocument): Promise<string | undefined> {
    const record = await storage.get("issuedRecords", doc.id);
    if (!record) return undefined; // the port never lets an issued document lack it
    const asset = await storage.get("assets", record.pdf);
    if (!asset) return undefined;
    const year = String(doc.fiscalYear);
    const dir = join(folder, year);
    const base = pdfFileName(doc.number);
    for (let n = 1; n < 1000; n++) {
      const name = n === 1 ? `${base}.pdf` : `${base} (${n}).pdf`;
      const file = join(dir, name);
      const size = sizeOf(file);
      if (size === asset.size) return undefined; // already here
      if (size !== undefined) continue; // another file has this name
      const found = await storage.getAsset(record.pdf);
      if (!found) return undefined;
      mkdirSync(dir, { recursive: true });
      const temp = join(dir, `.${name}.${process.pid}.partial`);
      try {
        writeFileSync(temp, new Uint8Array(await found.bytes.arrayBuffer()), { flush: true });
        renameSync(temp, file);
      } catch (err) {
        rmSync(temp, { force: true });
        throw err;
      }
      return `${year}/${name}`;
    }
    throw new Error(`Too many files named ${base}`);
  }
}

/**
 * A document number as a file name (without `.pdf`): characters no file
 * system takes (`/ \ : * ? " < > |`, control characters) become "-",
 * trailing dots and spaces go (Windows drops them), Windows' reserved
 * names get a "_", and it is never empty. Never a path: a number's template
 * may hold "/".
 */
export function pdfFileName(number: string): string {
  let name = number
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .replace(/[. ]+$/, "")
    .trim()
    .slice(0, 150);
  if (name === "" || /^\.+$/.test(name)) name = "invoice";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = `_${name}`;
  return name;
}

function sizeOf(file: string): number | undefined {
  try {
    return statSync(file).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** What to tell the user, with a next step. */
function describe(err: unknown, folder: string, number: string): string {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  const what = number ? `${number}.pdf could not be saved` : "Issued PDFs could not be saved";
  switch (code) {
    case "ENOENT":
      return `${what}: the folder ${folder} is not there (a drive that is not connected?). Connect it, or choose another folder; it is tried again at the next start or issue.`;
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return `${what}: Inevoice may not write in ${folder}. Choose another folder.`;
    case "ENOSPC":
    case "EDQUOT":
      return `${what}: the disk is full. Free some space; it is tried again at the next start or issue.`;
    default:
      return `${what} in ${folder}: ${err instanceof Error ? err.message : String(err)}. Choose another folder if it keeps happening.`;
  }
}
