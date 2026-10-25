import { z } from "zod";

/**
 * Units of measure a line can be billed in, as UN/ECE Recommendation 20 codes
 * (EN 16931 BT-130). Names as Rec 20 gives them, less its "[unit of time]"
 * qualifiers; codes and names checked against the code list
 * Peppol BIS Billing 3.0 publishes (May 2026 release).
 *
 * **A curated, closed list**, not the whole of Rec 20 and not a format check.
 * Rec 20 has some 1,750 codes (Peppol's list adds 400 Rec 21 packaging codes),
 * nearly all of them engineering units nobody working alone bills in, and each
 * would need a translated label before the UI could offer it. A format check
 * (`[A-Z0-9]{2,3}`) would accept codes that do not exist — `HRS` and `PCE` are
 * the classic mistakes for hour and piece — which a structured e-invoice
 * validator then rejects. Adding a unit is adding a row here.
 */
export const UNITS = {
  // Counts
  C62: "one",
  H87: "piece",
  EA: "each",
  PR: "pair",
  SET: "set",
  NAR: "number of articles",
  LS: "lump sum",
  E48: "service unit",
  ACT: "activity",
  E51: "job",
  E54: "trip",
  D68: "number of words",
  ZP: "page",
  // Time
  SEC: "second",
  MIN: "minute",
  HUR: "hour",
  LH: "labour hour",
  DAY: "day",
  E49: "working day",
  WEE: "week",
  MON: "month",
  QAN: "quarter (of a year)",
  ANN: "year",
  // Mass
  GRM: "gram",
  KGM: "kilogram",
  TNE: "tonne (metric ton)",
  ONZ: "ounce (avoirdupois)",
  LBR: "pound",
  // Length, area, volume
  MMT: "millimetre",
  CMT: "centimetre",
  MTR: "metre",
  KMT: "kilometre",
  INH: "inch",
  FOT: "foot",
  YRD: "yard",
  SMI: "mile (statute mile)",
  MTK: "square metre",
  FTK: "square foot",
  MLT: "millilitre",
  LTR: "litre",
  MTQ: "cubic metre",
  GLL: "gallon (US)",
  // Energy, data
  KWH: "kilowatt hour",
  E34: "gigabyte",
} as const;

export type UnitCode = keyof typeof UNITS;

export const UNIT_CODES = Object.keys(UNITS) as [UnitCode, ...UnitCode[]];

export const UnitCodeSchema = z.enum(UNIT_CODES, {
  error: (issue) => `Not a supported UN/ECE Rec 20 unit code: ${String(issue.input)}`,
});
