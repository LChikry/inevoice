import type { BankDetails } from "./types";
import type { LabelKey } from "./i18n";

/**
 * The bank fields, in display order, with the i18n key that labels each one.
 *
 * Single source of truth: the settings form, the HTML footer and the react-pdf
 * footer all iterate this. Adding a bank field means adding it here and to
 * `BankDetails` — nothing else enumerates them.
 */
export const BANK_FIELDS: ReadonlyArray<{
  key: keyof BankDetails;
  labelKey: LabelKey;
}> = [
  { key: "accountName", labelKey: "accountName" },
  { key: "bankName", labelKey: "bankName" },
  { key: "iban", labelKey: "iban" },
  { key: "rib", labelKey: "rib" },
  { key: "swift", labelKey: "swift" },
  { key: "accountNumber", labelKey: "accountNumber" },
];
