import { z } from "zod";
import { ClockStampSchema, type ClockStamp } from "../operations/hlc";
import {
  IdSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  MAX_AMOUNT,
  type Id,
  type IsoDate,
  type IsoDateTime,
  type Money,
} from "./scalars";

/**
 * A **payment**: money received against a document, or refunded. A record of
 * its own, not part of the document, because an issued document is frozen and
 * payments arrive after it is issued; keeping them apart means a draft and an
 * issued document total the same way (`computeTotals(document, payments)`),
 * and recording a payment never touches the document.
 *
 * What an issued document *printed* as paid is frozen in its issued record
 * (its totals), so the PDF that was sent stays explained however many
 * payments follow.
 */
export interface Payment {
  id: Id;
  /** The document it is paid against. */
  documentId: Id;
  /**
   * Minor units in that document's currency, never zero: positive is money
   * received, negative a refund.
   */
  amount: Money;
  date: IsoDate;
  /** The clock stamp of its last change, which last-writer-wins compares. */
  lastChange: ClockStamp;
  /**
   * Set when the payment is deleted (entered by mistake). The record stays, as
   * a tombstone, so a syncing device learns of it; deleted payments count for
   * nothing.
   */
  deletedAt?: IsoDateTime;
}

export const PaymentSchema = z.strictObject({
  id: IdSchema,
  documentId: IdSchema,
  amount: z
    .int()
    .min(-MAX_AMOUNT)
    .max(MAX_AMOUNT)
    .refine((a) => a !== 0, { error: "A payment moves money: its amount is not 0" }),
  date: IsoDateSchema,
  lastChange: ClockStampSchema,
  deletedAt: IsoDateTimeSchema.exactOptional(),
});
