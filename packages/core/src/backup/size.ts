/**
 * How large a backup may get before the user is told about it.
 *
 * The threshold and the sentence that explains it have one home, and it is
 * here because both are facts about the codec: annexes travel as base64, which
 * is where "a third larger" comes from, and core owns the codec.
 */
export const OVERSIZE_BACKUP_BYTES = 25 * 1024 * 1024;

/** The size `rawBytes` of annex PDFs take once base64-encoded into a backup. */
export function base64Size(rawBytes: number): number {
  return Math.ceil(rawBytes / 3) * 4;
}

/**
 * A warning for a backup of `encodedBytes`, or `undefined` when it is small
 * enough to say nothing about.
 *
 * `encodedBytes` is the size of the backup itself. A caller holding raw annex
 * bytes converts with `base64Size` first — comparing raw PDF bytes against a
 * limit on encoded output is how the same number came to mean two things.
 *
 * `subject` opens the sentence, verb included: "Backup is", "Export is".
 */
export function oversizeWarning(subject: string, encodedBytes: number): string | undefined {
  if (encodedBytes <= OVERSIZE_BACKUP_BYTES) return undefined;
  const mb = (encodedBytes / 1024 / 1024).toFixed(1);
  return (
    `${subject} ${mb} MB — embedded PDF annexes make base64 backups about 33% ` +
    "larger than the originals."
  );
}
