import { z } from "zod";
import { AssetHashSchema, type AssetHash } from "../assets/asset";
import { PercentSchema, QuantitySchema, SignedDecimalSchema, type Decimal } from "./decimal";
import {
  AmountSchema,
  IdSchema,
  IsoDateSchema,
  UnsignedAmountSchema,
  type Id,
  type Money,
} from "./scalars";
import { VatCategorySchema, type VatCategory } from "./tax";
import { UnitCodeSchema, type UnitCode } from "./units";

/**
 * One row of a document's items: what was sold, how much of it, at what price,
 * under which tax. Its amount is derived (`computeTotals`), never stored.
 */
export interface Line {
  id: Id;
  /** Item name (EN 16931 BT-153). May be empty while the document is a draft. */
  title: string;
  /** Item description (BT-154). */
  description?: string;
  /** Invoiced quantity (BT-129): an exact decimal, never negative. */
  quantity: Decimal;
  /** Unit of measure (BT-130). */
  unit: UnitCode;
  /**
   * Net price of one unit (BT-146), in minor units. Negative is a **credit
   * line**, which is supported: the totals keep its own amount as its tax
   * base.
   */
  unitPrice: Money;
  tax: LineTax;
  /** The ids of the annexes this line cites, rendered as `[A]`. Many-to-many. */
  citations: Id[];
  /** Values of the document's custom columns, by column id. A missing key is an empty cell. */
  custom: Record<Id, CellValue>;
}

/** VAT category (BT-151) and rate in percent (BT-152), e.g. `{ category: "S", rate: "20" }`. */
export interface LineTax {
  category: VatCategory;
  rate: Decimal;
}

/**
 * The type of a custom column (a Sheet view feature), which decides what its
 * cells hold:
 * - `number`, `percent` — a signed exact decimal (`"-5"`, `"12.5"`);
 * - `money` — integer minor units in the document's currency;
 * - `text` — any string;
 * - `date` — an ISO date;
 * - `duration` — whole seconds, never negative (displayed as hours and minutes).
 */
export const COLUMN_TYPES = ["number", "money", "percent", "text", "date", "duration"] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

/** A custom column, defined on the document so every line types its cell the same way. */
export interface ColumnDefinition {
  id: Id;
  /** The header. May be empty while the column is being named. */
  name: string;
  type: ColumnType;
  /**
   * A computed column (task SV2): its cells are this formula's value on each
   * line (`[Hours] * [Rate]`), never stored. Not for text or date columns.
   */
  formula?: string;
  /**
   * The line field this column's value is written into, so it drives the
   * line's amount ("Hours × Rate" sets the quantity). Only with a formula;
   * one column per field.
   */
  drives?: "quantity" | "unitPrice";
  /** Kept off the page (a working column, such as a rate): shown in the Sheet view only. */
  hidden?: true;
}

export type CellValue = string | number;

const CELL_SCHEMAS: Record<ColumnType, z.ZodType<CellValue>> = {
  number: SignedDecimalSchema,
  percent: SignedDecimalSchema,
  money: AmountSchema,
  text: z.string(),
  date: IsoDateSchema,
  // 10^12 seconds is some 30,000 years: far past any real duration, and exact.
  duration: z.int().min(0).max(10 ** 12),
};

/** Why `value` cannot be a cell of a `type` column, or `undefined` when it can. */
export function cellValueProblem(type: ColumnType, value: CellValue): string | undefined {
  if (typeof type !== "string" || !Object.hasOwn(CELL_SCHEMAS, type)) return "Not a column type";
  const r = CELL_SCHEMAS[type].safeParse(value);
  return r.success ? undefined : `Not a ${type} value: ${shown(value)}`;
}

/** A value as a message can show it, whatever it is: no conversion that can throw. */
function shown(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return value === null ? "null" : typeof value;
}

/**
 * A discount on the whole document: a percentage of the subtotal, or a fixed
 * amount. Neither is entered negative — that would be a surcharge. A
 * percentage of a *negative* subtotal (a document of credit lines) is itself
 * negative: 10% off a −10.00 credit is −1.00, so 10% less money moves. It is
 * prorated to no line then, since nothing is prorated unless the subtotal is
 * positive; each line keeps its own amount as its tax base.
 */
export type Discount = { kind: "percent"; rate: Decimal } | { kind: "fixed"; amount: Money };

/**
 * A PDF attached to a document. Its letter (A, B, …) is its position in the
 * document's list and is never stored; its bytes are an asset, named by hash.
 * It has an id of its own because the same file may be attached twice, under
 * two titles, and each is cited separately.
 */
export interface Annex {
  id: Id;
  assetHash: AssetHash;
  /** May be empty, while being typed or when the file name says enough. */
  title: string;
}

export const LineTaxSchema = z.strictObject({ category: VatCategorySchema, rate: PercentSchema });

/**
 * A line's custom cells, by column id. zod skips a `__proto__` key without a
 * word (assigning it would replace the result's prototype), and `JSON.parse`
 * makes one an ordinary own key — so an imported cell keyed `__proto__` would
 * vanish. It is reported here instead; `IdSchema` refuses the other reserved
 * keys.
 */
const CustomCellsSchema = z.preprocess(
  (raw, ctx) => {
    if (typeof raw === "object" && raw !== null && Object.hasOwn(raw, "__proto__")) {
      const message = "__proto__ cannot be a column id";
      ctx.addIssue({ code: "custom", path: ["__proto__"], message, input: raw });
    }
    return raw;
  },
  z.record(IdSchema, z.union([z.string(), z.number()])),
);

export const LineSchema = z.strictObject({
  id: IdSchema,
  title: z.string(),
  description: z.string().exactOptional(),
  quantity: QuantitySchema,
  unit: UnitCodeSchema,
  unitPrice: AmountSchema,
  tax: LineTaxSchema,
  citations: z.array(IdSchema),
  custom: CustomCellsSchema,
});

export const ColumnDefinitionSchema = z
  .strictObject({
    id: IdSchema,
    name: z.string(),
    type: z.enum(COLUMN_TYPES),
    formula: z.string().min(1).max(500).exactOptional(),
    drives: z.enum(["quantity", "unitPrice"]).exactOptional(),
    hidden: z.literal(true).exactOptional(),
  })
  .superRefine((c, ctx) => {
    if (c.formula !== undefined && (c.type === "text" || c.type === "date")) {
      ctx.addIssue({ code: "custom", path: ["formula"], message: "A text or date column cannot be computed" });
    }
    if (c.drives !== undefined && c.formula === undefined) {
      ctx.addIssue({ code: "custom", path: ["drives"], message: "Only a computed column can drive a line's field" });
    }
  });

export const DiscountSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("percent"), rate: PercentSchema }),
  z.strictObject({ kind: z.literal("fixed"), amount: UnsignedAmountSchema }),
]);

export const AnnexSchema = z.strictObject({
  id: IdSchema,
  assetHash: AssetHashSchema,
  title: z.string(),
});
