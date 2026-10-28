import { describe, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import * as v3 from "./v3";

// Each v3 type is written by hand (for its comments, and for the `?: never`
// keys that make wrong documents unwritable) next to a schema written apart.
// This checks, under `pnpm typecheck`, that the two say the same thing: what
// a schema parses is assignable to the type, and a value of the type is what
// the schema takes. A field added to one and not the other fails here.

type Out<S extends z.ZodType> = z.output<S>;
type In<S extends z.ZodType> = z.input<S>;

describe("v3 types and schemas agree", () => {
  it("records", () => {
    expectTypeOf<Out<typeof v3.BusinessSchema>>().toExtend<v3.Business>();
    expectTypeOf<v3.Business>().toExtend<In<typeof v3.BusinessSchema>>();
    expectTypeOf<Out<typeof v3.ClientSchema>>().toExtend<v3.Client>();
    expectTypeOf<v3.Client>().toExtend<In<typeof v3.ClientSchema>>();
    expectTypeOf<Out<typeof v3.DocumentSchema>>().toExtend<v3.Document>();
    expectTypeOf<v3.Document>().toExtend<In<typeof v3.DocumentSchema>>();
    expectTypeOf<Out<typeof v3.AssetSchema>>().toExtend<v3.Asset>();
    expectTypeOf<v3.Asset>().toExtend<In<typeof v3.AssetSchema>>();
    expectTypeOf<Out<typeof v3.IssuedRecordSchema>>().toExtend<v3.IssuedRecordData>();
    expectTypeOf<v3.IssuedRecordData>().toExtend<In<typeof v3.IssuedRecordSchema>>();
    expectTypeOf<Out<typeof v3.OperationSchema>>().toExtend<v3.Operation>();
    expectTypeOf<v3.Operation>().toExtend<In<typeof v3.OperationSchema>>();
  });

  it("parts", () => {
    expectTypeOf<Out<typeof v3.AddressSchema>>().toExtend<v3.Address>();
    expectTypeOf<v3.Address>().toExtend<In<typeof v3.AddressSchema>>();
    expectTypeOf<Out<typeof v3.DraftAddressSchema>>().toExtend<v3.DraftAddress>();
    expectTypeOf<v3.DraftAddress>().toExtend<In<typeof v3.DraftAddressSchema>>();
    expectTypeOf<Out<typeof v3.ContactSchema>>().toExtend<v3.Contact>();
    expectTypeOf<Out<typeof v3.TaxIdSchema>>().toExtend<v3.TaxId>();
    expectTypeOf<v3.TaxId>().toExtend<In<typeof v3.TaxIdSchema>>();
    expectTypeOf<Out<typeof v3.BankAccountSchema>>().toExtend<v3.BankAccount>();
    expectTypeOf<v3.BankAccount>().toExtend<In<typeof v3.BankAccountSchema>>();
    expectTypeOf<Out<typeof v3.DraftBankAccountSchema>>().toExtend<v3.BankAccount>();
    expectTypeOf<v3.BankAccount>().toExtend<In<typeof v3.DraftBankAccountSchema>>();
    expectTypeOf<Out<typeof v3.PartySnapshotSchema>>().toExtend<v3.PartySnapshot>();
    expectTypeOf<v3.PartySnapshot>().toExtend<In<typeof v3.PartySnapshotSchema>>();
    expectTypeOf<Out<typeof v3.ClientSnapshotSchema>>().toExtend<v3.ClientSnapshot>();
    expectTypeOf<v3.ClientSnapshot>().toExtend<In<typeof v3.ClientSnapshotSchema>>();
    expectTypeOf<Out<typeof v3.ProvenanceSchema>>().toExtend<v3.Provenance>();
    expectTypeOf<v3.Provenance>().toExtend<In<typeof v3.ProvenanceSchema>>();
    expectTypeOf<Out<typeof v3.LineSchema>>().toExtend<v3.Line>();
    expectTypeOf<v3.Line>().toExtend<In<typeof v3.LineSchema>>();
    expectTypeOf<Out<typeof v3.DiscountSchema>>().toExtend<v3.Discount>();
    expectTypeOf<v3.Discount>().toExtend<In<typeof v3.DiscountSchema>>();
    expectTypeOf<Out<typeof v3.PaymentSchema>>().toExtend<v3.Payment>();
    expectTypeOf<v3.Payment>().toExtend<In<typeof v3.PaymentSchema>>();
    expectTypeOf<Out<typeof v3.AnnexSchema>>().toExtend<v3.Annex>();
    expectTypeOf<Out<typeof v3.ColumnDefinitionSchema>>().toExtend<v3.ColumnDefinition>();
    expectTypeOf<Out<typeof v3.TermsSchema>>().toExtend<v3.Terms>();
    expectTypeOf<v3.Terms>().toExtend<In<typeof v3.TermsSchema>>();
    expectTypeOf<Out<typeof v3.DesignSnapshotSchema>>().toExtend<v3.DesignSnapshot>();
    expectTypeOf<v3.DesignSnapshot>().toExtend<In<typeof v3.DesignSnapshotSchema>>();
    expectTypeOf<Out<typeof v3.DocumentTotalsSchema>>().toExtend<v3.DocumentTotals>();
    expectTypeOf<v3.DocumentTotals>().toExtend<In<typeof v3.DocumentTotalsSchema>>();
    expectTypeOf<Out<typeof v3.PatchSchema>>().toExtend<v3.Patch>();
    expectTypeOf<v3.Patch>().toExtend<In<typeof v3.PatchSchema>>();
    expectTypeOf<Out<typeof v3.HlcSchema>>().toExtend<v3.Hlc>();
    expectTypeOf<Out<typeof v3.ClockStampSchema>>().toExtend<v3.ClockStamp>();
    expectTypeOf<v3.ClockStamp>().toExtend<In<typeof v3.ClockStampSchema>>();
    expectTypeOf<Out<typeof v3.MonthDaySchema>>().toExtend<v3.MonthDay>();
  });
});
