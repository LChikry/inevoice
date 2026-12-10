import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { z } from "zod";

/**
 * This computer's settings for the app, as main keeps them in
 * `<userData>/settings.json`: what belongs to the machine rather than to the
 * library (which travels in backups and snapshots). Read once at start,
 * validated; a file that does not parse is reported and the defaults are
 * used (it is rewritten at the next change). Written through a temporary
 * file and a rename, so a crash never leaves half a file.
 */
const SettingsSchema = z.object({
  /** The issued-PDF folder (absolute), or null: none. */
  pdfFolder: z.string().min(1).refine(isAbsolute, "not an absolute path").nullable().default(null),
});
export type DesktopSettings = z.infer<typeof SettingsSchema>;

export class Settings {
  private value: DesktopSettings;

  constructor(
    private readonly file: string,
    log: (message: string) => void,
  ) {
    let raw: unknown = {};
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`settings: ${file} could not be read (${String(err)}); using the defaults`);
    }
    const parsed = SettingsSchema.safeParse(raw);
    if (!parsed.success) log(`settings: ${file} is not valid (${parsed.error.message}); using the defaults`);
    this.value = parsed.success ? parsed.data : SettingsSchema.parse({});
  }

  get current(): DesktopSettings {
    return this.value;
  }

  set(change: Partial<DesktopSettings>): void {
    const next = SettingsSchema.parse({ ...this.value, ...change });
    const temp = `${this.file}.partial`;
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { flush: true });
    renameSync(temp, this.file);
    this.value = next;
  }
}
