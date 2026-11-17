import { describe, expect, it } from "vitest";
import {
  cleanCell,
  CSV_LAYOUTS,
  csvCell,
  decodeText,
  layoutForLocale,
  normalizeDate,
  normalizeNumber,
  parseCsv,
  sniffDateOrder,
  sniffDecimalMark,
  sniffDelimiter,
  writeCsv,
} from "./table";

const bytes = (...b: number[]) => new Uint8Array(b);
const utf8 = (s: string) => new TextEncoder().encode(s);

describe("decodeText", () => {
  it("follows a byte-order mark and drops it", () => {
    expect(decodeText(bytes(0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xa9))).toEqual({ text: "aé", encoding: "utf-8" });
    expect(decodeText(bytes(0xff, 0xfe, 0x61, 0x00, 0xe9, 0x00))).toEqual({ text: "aé", encoding: "utf-16le" });
    expect(decodeText(bytes(0xfe, 0xff, 0x00, 0x61, 0x00, 0xe9))).toEqual({ text: "aé", encoding: "utf-16be" });
  });
  it("reads valid UTF-8 as UTF-8, and anything else as Windows-1252 (Excel's CSV on Windows)", () => {
    expect(decodeText(utf8("Désignation;Qté"))).toEqual({ text: "Désignation;Qté", encoding: "utf-8" });
    // "Désignation;€" in Windows-1252
    expect(decodeText(bytes(0x44, 0xe9, 0x73, 0x3b, 0x80))).toEqual({ text: "Dés;€", encoding: "windows-1252" });
  });
  it("takes the encoding the user chose", () => {
    expect(decodeText(bytes(0x8e), "macintosh").text).toBe("é");
    expect(decodeText(utf8("é"), "windows-1252").text).toBe("Ã©");
  });
});

describe("parseCsv", () => {
  it("reads quoted cells with delimiters, doubled quotes and line breaks", () => {
    expect(parseCsv('a,"b, c","say ""hi""","two\nlines"\r\nd,e,f,g\r\n', ",")).toEqual([
      ["a", "b, c", 'say "hi"', "two\nlines"],
      ["d", "e", "f", "g"],
    ]);
  });
  it("drops blank lines and pads short rows", () => {
    expect(parseCsv("a;b;c\n\n1;2\r3", ";")).toEqual([
      ["a", "b", "c"],
      ["1", "2", ""],
      ["3", "", ""],
    ]);
  });
  it("never throws on unbalanced quotes", () => {
    expect(parseCsv('a,"b\nc', ",")).toEqual([["a", "b\nc"]]);
  });
});

describe("sniffDelimiter", () => {
  it("finds the semicolon of a French CSV, even with decimal commas", () => {
    expect(sniffDelimiter("Désignation;Qté;Prix\nConseil;1,5;450,00\nAudit;2;1 200,50\n")).toBe(";");
  });
  it("finds the comma of a US CSV with quoted thousands", () => {
    expect(sniffDelimiter('Item,Qty,Price\nConsulting,1.5,"1,200.00"\nAudit,2,450.00\n')).toBe(",");
  });
  it("finds tabs and pipes", () => {
    expect(sniffDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    expect(sniffDelimiter("a|b\n1|2")).toBe("|");
  });
});

describe("sniffDecimalMark", () => {
  it("reads a comma from French numbers", () => {
    expect(sniffDecimalMark(["1,5", "450,00", "1 200,50", "Conseil"])).toBe(",");
    expect(sniffDecimalMark(["1.234,56"])).toBe(",");
  });
  it("reads a point from US numbers", () => {
    expect(sniffDecimalMark(["1.5", "1,200.00", "$450.00"])).toBe(".");
  });
  it("says nothing when no number tells", () => {
    expect(sniffDecimalMark(["1", "1,234", "12", "text"])).toBeUndefined();
  });
});

describe("normalizeNumber", () => {
  it.each([
    ["1 234,56", ",", "1234.56"],
    ["1 234,5", ",", "1234.5"],
    ["1.234,56", ",", "1234.56"],
    ["-12,50 €", ",", "-12.5"],
    ["1,234.56", ".", "1234.56"],
    ["$1,200.00", ".", "1200"],
    ["(45.10)", ".", "-45.1"],
    ["−7", ".", "-7"],
    ["20 %", ",", "20"],
    ["EUR 3.5", ".", "3.5"],
    ["0007", ".", "7"],
    [".5", ".", "0.5"],
    ["1'234.5", ".", "1234.5"],
  ])("%s with %s → %s", (text, mark, out) => {
    expect(normalizeNumber(text, mark as "." | ",")).toBe(out);
  });
  it.each(["", "abc", "1.2.3", "12-3", "1,2,3.4.5", "1,5", "12,34.5", "1 23,5"])("%j is not a number", (t) => {
    expect(normalizeNumber(t, ".")).toBeUndefined();
  });
  it("reads one mark as grouping only in threes", () => {
    expect(normalizeNumber("1,5", ",")).toBe("1.5");
    expect(normalizeNumber("1,500", ".")).toBe("1500");
    expect(normalizeNumber("1.500", ",")).toBe("1500");
  });
  it("never rounds a long decimal", () => {
    expect(normalizeNumber("0,123456789", ",")).toBe("0.123456789");
  });
});

describe("dates", () => {
  it("sniffs the order of day and month", () => {
    expect(sniffDateOrder(["17/04/2026", "03/05/2026"])).toBe("dmy");
    expect(sniffDateOrder(["04/17/2026"])).toBe("mdy");
    expect(sniffDateOrder(["03/04/2026"])).toBeUndefined();
    expect(sniffDateOrder(["2026/04/17"])).toBe("ymd");
  });
  it("normalises dates to ISO, refusing impossible ones", () => {
    expect(normalizeDate("17/04/2026", "dmy")).toBe("2026-04-17");
    expect(normalizeDate("04/17/2026", "mdy")).toBe("2026-04-17");
    expect(normalizeDate("17.04.26", "dmy")).toBe("2026-04-17");
    expect(normalizeDate("2026-04-17", "mdy")).toBe("2026-04-17");
    expect(normalizeDate("2026-04-17T10:00:00Z", "dmy")).toBe("2026-04-17");
    expect(normalizeDate("31/02/2026", "dmy")).toBeUndefined();
    expect(normalizeDate("17/04", "dmy")).toBeUndefined();
    expect(normalizeDate("soon", "dmy")).toBeUndefined();
  });
});

describe("csvCell — injection and identifiers", () => {
  it.each(["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "=HYPERLINK(\"http://x\")"])("%j is neutralised", (c) => {
    const out = csvCell(c);
    expect(out.replace(/^"/, "")).toMatch(/^'/);
  });
  it("leaves plain numbers, negative ones included", () => {
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("12")).toBe("12");
  });
  it("keeps a 24-digit identifier and leading zeros as text (a tab before them)", () => {
    expect(csvCell("123456789012345678901234")).toBe('"\t123456789012345678901234"');
    expect(csvCell("00123")).toBe('"\t00123"');
    expect(csvCell("12345678901")).toBe("12345678901");
  });
  it("quotes delimiters, quotes and line breaks", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell("a;b", ";")).toBe('"a;b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });
  it("reads its own cells back", () => {
    for (const c of ["=1+1", "@x", "-1+1", "123456789012345678901234", "00123", "plain", "-12.5"]) {
      const [[back]] = parseCsv(csvCell(c), ",") as [[string]];
      expect(cleanCell(back)).toBe(c);
    }
  });
});

describe("writeCsv", () => {
  it("writes UTF-8 with a BOM and CRLF, numbers in the layout's mark", async () => {
    const blob = writeCsv([["Item", "Total"], ["Conseil é", { num: "-1234.5" }]], CSV_LAYOUTS.semicolon);
    const raw = new Uint8Array(await blob.arrayBuffer());
    expect([...raw.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(decodeText(raw).text).toBe("Item;Total\r\nConseil é;-1234,5\r\n");
    const us = decodeText(new Uint8Array(await writeCsv([[{ num: "1234.5" }, "x"]]).arrayBuffer())).text;
    expect(us).toBe("1234.5,x\r\n");
  });
  it("picks the layout a locale's spreadsheet expects", () => {
    expect(layoutForLocale("fr-FR")).toBe("semicolon");
    expect(layoutForLocale("de-DE")).toBe("semicolon");
    expect(layoutForLocale("en-US")).toBe("comma");
    expect(layoutForLocale("not a locale!!")).toBe("comma");
  });
});
