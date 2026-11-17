import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readXlsx } from "./xlsx";

/** A workbook as Excel writes one: shared strings (one rich), a date style, a formula, an inline string, a gap. */
function workbook(sheet: string, extra: Record<string, string> = {}): Blob {
  const files: Record<string, string> = {
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets><sheet name="Lignes &amp; prix" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst count="4"><si><t>Désignation</t></si><si><r><rPr><b/></rPr><t>Conseil </t></r><r><t xml:space="preserve">&amp; audit</t></r></si><si><t>Qté</t></si><si><t>漢字</t><rPh><t>かんじ</t></rPh></si></sst>`,
    "xl/styles.xml": `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": sheet,
    ...extra,
  };
  const z = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
  return new Blob([z as BlobPart]);
}

const SHEET = `<worksheet><cols><col min="1" max="1"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="inlineStr"><is><t>Prix</t></is></c><c r="D1" t="inlineStr"><is><t>Date</t></is></c></row>
<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>1.5</v></c><c r="C2" s="2"><v>12.300000000000001</v></c><c r="D2" s="1"><v>46129</v></c></row>
<row r="4"><c r="A4" t="s"><v>3</v></c><c r="C4"><f>B2*2</f><v>3</v></c><c r="D4" t="b"><v>1</v></c><c r="E4" t="e"><v>#DIV/0!</v></c></row>
<row r="5"><c r="A5" t="str"><f>A1</f><v>Désignation</v></c><c r="B5"><v>1.2345678901234568E+23</v></c><c r="C5" s="3"><v>45000.75</v></c><c r="D5" s="4"><v>0.055</v></c></row>
<row r="6"/></sheetData></worksheet>`;

describe("readXlsx", () => {
  it("reads the first sheet as text a CSV would hold", async () => {
    const { sheet, rows } = await readXlsx(workbook(SHEET));
    expect(sheet).toBe("Lignes & prix");
    expect(rows).toEqual([
      ["Désignation", "Qté", "Prix", "Date", ""],
      ["Conseil & audit", "1.5", "12.3", "2026-04-17", ""],
      ["", "", "", "", ""],
      ["漢字", "", "3", "TRUE", "#DIV/0!"],
      ["Désignation", "1.23456789012346e+23", "2023-03-15", "5.5%", ""],
    ]);
  });
  it("reads a 1904-dated workbook", async () => {
    const book = workbook(`<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>0</v></c><c r="B1" s="1"><v>44667</v></c></row></sheetData></worksheet>`, {
      "xl/workbook.xml": `<workbook><workbookPr date1904="1"/><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    });
    expect((await readXlsx(book)).rows).toEqual([["0", "2026-04-17"]]);
  });
  it("says what is wrong with a file that is not a workbook", async () => {
    await expect(readXlsx(new Blob(["not a zip"]))).rejects.toThrow(/not an Excel workbook/);
    const docx = new Blob([zipSync({ "word/document.xml": strToU8("<w/>") }) as BlobPart]);
    await expect(readXlsx(docx)).rejects.toThrow(/no workbook part/);
  });
  it("stops at maxRows", async () => {
    expect((await readXlsx(workbook(SHEET), { maxRows: 2 })).rows).toHaveLength(2);
  });
});
