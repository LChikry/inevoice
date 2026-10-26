import { z } from "zod";
import { ClockStampSchema, type ClockStamp } from "../operations/hlc";
import { CurrencyCodeSchema, type CurrencyCode } from "./currency";
import {
  AddressSchema,
  contactShape,
  reachable,
  TaxIdListSchema,
  type Address,
  type ClientSnapshot,
  type Contact,
  type TaxId,
} from "./party";
import { describeIssues, reportDuplicates } from "./refine";
import {
  IdSchema,
  IsoDateTimeSchema,
  LanguageSchema,
  NonBlankSchema,
  type Id,
  type IsoDateTime,
  type Language,
} from "./scalars";

/**
 * A **client**: a saved billing counterparty. A document copies a client's
 * details into its buyer (`buyerSnapshot`) and keeps the link only to group
 * documents by client; editing a client never rewrites a document.
 *
 * There is no acronym. It existed to number invoices per client, and numbering
 * no longer involves the client at all; the views label a client by its name.
 */
export interface Client {
  id: Id;
  /** The name documents bill (EN 16931 BT-44). */
  name: string;
  /** In order of preference: a new document bills the first. */
  addresses: ClientAddress[];
  /** In order of preference: a new document copies the first. */
  contacts: ClientContact[];
  taxIds: TaxId[];
  website?: string;
  /** What a new document for this client starts with, over the business's defaults. */
  defaultCurrency?: CurrencyCode;
  defaultLanguage?: Language;
  createdAt: IsoDateTime;
  /** The clock stamp of its last change (see `Business.lastChange`). */
  lastChange: ClockStamp;
  /**
   * Set when the client is deleted. The record stays, as a tombstone, so that
   * a device syncing later learns of the deletion instead of bringing the
   * client back; the views treat it as gone.
   */
  deletedAt?: IsoDateTime;
}

export interface ClientAddress {
  id: Id;
  /** "Head office", "Accounts payable"… */
  label?: string;
  address: Address;
}

export interface ClientContact extends Contact {
  id: Id;
}

export const ClientSchema = z
  .strictObject({
    id: IdSchema,
    name: NonBlankSchema,
    addresses: z.array(
      z.strictObject({
        id: IdSchema,
        label: NonBlankSchema.exactOptional(),
        address: AddressSchema,
      }),
    ),
    contacts: z.array(reachable(z.strictObject({ id: IdSchema, ...contactShape }))),
    taxIds: TaxIdListSchema,
    website: NonBlankSchema.exactOptional(),
    defaultCurrency: CurrencyCodeSchema.exactOptional(),
    defaultLanguage: LanguageSchema.exactOptional(),
    createdAt: IsoDateTimeSchema,
    lastChange: ClockStampSchema,
    deletedAt: IsoDateTimeSchema.exactOptional(),
  })
  .superRefine((c, ctx) => {
    const dup = (what: string) => (id: string) => `Duplicate ${what} id: ${id}`;
    reportDuplicates(ctx, ["addresses"], c.addresses, (a) => a.id, dup("address"));
    reportDuplicates(ctx, ["contacts"], c.contacts, (a) => a.id, dup("contact"));
  });

/**
 * The client as a document's buyer — a detached copy, linked by `clientId` —
 * or why there is none. Bills the address with `addressId` when the client
 * has it, else the first; copies the first contact.
 *
 * The client is parsed first (a fresh copy, so nothing is shared with the
 * record). A client the schema refuses gets no snapshot and the reason: an
 * empty buyer would drop the `clientId` and silently make the document
 * Unregistered, and a copy of the fields present would put unchecked data on
 * it.
 */
export function buyerSnapshot(
  client: Client,
  addressId?: Id,
): { ok: true; snapshot: ClientSnapshot } | { ok: false; error: string } {
  const parsed = ClientSchema.safeParse(client);
  if (!parsed.success) return { ok: false, error: describeIssues(parsed.error) };
  const c = parsed.data;
  const billed = c.addresses.find((a) => a.id === addressId) ?? c.addresses[0];
  const contact = c.contacts[0];
  const snapshot: ClientSnapshot = {
    clientId: c.id,
    name: c.name,
    address: billed?.address ?? { lines: [] },
    taxIds: c.taxIds,
    ...(contact !== undefined ? { contact: contactOnly(contact) } : {}),
    ...(c.website !== undefined ? { website: c.website } : {}),
  };
  return { ok: true, snapshot };
}

function contactOnly({ id: _, ...contact }: ClientContact): Contact {
  return contact;
}
