import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdf } from "../src/lib/pdfImport";
import { parseRange, parseResultTrends, parseValue, parseHeaderDate, tidy } from "../src/lib/resultTrends";
import { toImportRows, toResults } from "../src/lib/importRows";
import { canonicalName } from "../src/lib/markers";
import { mergeResults } from "../src/lib/storage";
import { makeResultTrendsPdf } from "./fixtures/resultTrendsPdf";
import type { Result } from "../src/lib/types";

const lib = pdfjs as unknown as typeof import("pdfjs-dist");

async function parseFixture(rules = true) {
  const content = await readPdf(await makeResultTrendsPdf({ rules }), lib);
  return { content, parsed: parseResultTrends(content.pages) };
}

const EXPECTED = [
  ["Glucose", "2021-09-25", 92, "mg/dL", "65 - 99 mg/dL", 65, 99, ""],
  ["Glucose", "2025-02-22", 104, "mg/dL", "65 - 99 mg/dL", 65, 99, "High"],
  ["Glucose", "2023-01-31", 98, "mg/dL", "<100 mg/dL", null, 100, ""],
  ["HDL", "2021-09-25", 38, "mg/dL", ">39 mg/dL", 39, null, "Low"],
  ["HDL", "2023-01-31", 45, "mg/dL", ">39 mg/dL", 39, null, ""],
  ["eGFR", "2025-02-22", 69, "mL/min/1.73 m2", "Greater than >=90 mL/min/1.73 m2", 90, null, "Low"],
  ["LDL Calculated", "2021-09-25", 161, "mg/dL", "0 - 99 mg/dL", 0, 99, "High"],
  ["LDL Calculated", "2025-02-22", 88, "mg/dL", "0 - 99 mg/dL", 0, 99, ""],
];

function simplify(rows: Awaited<ReturnType<typeof parseFixture>>["parsed"]["rows"]) {
  return rows
    .map((r) => [r.markerName, r.reportDate, r.value, r.unit, r.rangeText, r.referenceLow, r.referenceHigh, r.flag])
    .sort((a, b) => String(a[0] + "" + a[1]).localeCompare(String(b[0] + "" + b[1])));
}
const sorted = [...EXPECTED].sort((a, b) => String(a[0] + "" + a[1]).localeCompare(String(b[0] + "" + b[1])));

describe("Result Trends PDF", () => {
  it("reads every value with its own range, unit and flag", async () => {
    const { parsed } = await parseFixture();
    expect(parsed.recognized).toBe(true);
    expect(simplify(parsed.rows)).toEqual(sorted);
    expect(parsed.unreadable).toEqual(["Urine Protein 2023-01-31: Negative"]);
  });

  it("finds the rows from the text alone when the PDF has no ruled lines", async () => {
    const { content, parsed } = await parseFixture(false);
    expect(content.pages[0].rules).toHaveLength(0);
    expect(simplify(parsed.rows)).toEqual(sorted);
  });

  it("leaves the date-of-birth line out of the AI fallback text", async () => {
    const { content } = await parseFixture();
    expect(content.text).toContain("Glucose");
    expect(content.text).not.toMatch(/Date of Birth/);
  });

  it("does not recognise a PDF without a Component/date header", async () => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText("Lipid panel  LDL 120 mg/dL", { x: 50, y: 700, size: 10, font });
    const content = await readPdf(await doc.save(), lib);
    expect(parseResultTrends(content.pages).recognized).toBe(false);
    expect(content.text).toContain("LDL 120");
  });
});

describe("import rules", () => {
  it("joins lab names to the built-in markers", () => {
    expect(canonicalName("LDL Calculated")).toBe("LDL cholesterol");
    expect(canonicalName("Hemoglobin A1c")).toBe("HbA1c");
    expect(canonicalName("ALT (SGPT)")).toBe("ALT");
    expect(canonicalName("Cholesterol/HDL  Ratio")).toBe("Cholesterol/HDL Ratio");
  });

  it("merges two overlapping files and skips duplicates", async () => {
    const { parsed } = await parseFixture();
    const first = toResults(toImportRows(parsed.rows, [], "device"), "Test Clinic") as Result[];
    expect(first).toHaveLength(8);
    expect(first.find((r) => r.markerName === "LDL cholesterol" && r.value === 161)?.flag).toBe("High");

    const saved = mergeResults([], first).results;
    // The same file again: every row is already saved, so none are ticked.
    const again = toImportRows(parsed.rows, saved, "device");
    expect(again.every((r) => r.duplicate && !r.include)).toBe(true);
    expect(toResults(again, "Test Clinic")).toBe("No results are ticked.");
    const merged = mergeResults(saved, first);
    expect(merged.added).toBe(0);
    expect(merged.skipped).toBe(8);
  });

  it("keeps each result's own range when one marker has several", async () => {
    const { parsed } = await parseFixture();
    const glucose = (toResults(toImportRows(parsed.rows, [], "device"), "Test Clinic") as Result[]).filter((r) => r.markerName === "Glucose");
    expect(glucose.map((r) => [r.reportDate, r.referenceLow, r.referenceHigh])).toEqual([
      ["2021-09-25", 65, 99],
      ["2023-01-31", null, 100],
      ["2025-02-22", 65, 99],
    ]);
  });

  it("parses messy range and value text", () => {
    expect(parseRange("Greater than >=90 mL/min/1.73 m2")).toEqual({ low: 90, high: null, unit: "mL/min/1.73 m2" });
    expect(parseRange("<=30 mg/dL")).toEqual({ low: null, high: 30, unit: "mg/dL" });
    expect(parseRange("0.60 - 1.30 mg/dL")).toEqual({ low: 0.6, high: 1.3, unit: "mg/dL" });
    expect(parseRange("Negative")).toEqual({ low: null, high: null, unit: "" });
    expect(parseValue("75 mL/min/1.73 m2")).toEqual({ value: 75, unit: "mL/min/1.73 m2" });
    expect(parseValue("<0.5 mg/L")).toEqual({ value: 0.5, unit: "mg/L" });
    expect(parseValue("Negative")).toBeNull();
    expect(tidy("143 mg/ dL")).toBe("143 mg/dL");
    expect(parseHeaderDate("Dec 1, 2023")).toBe("2023-12-01");
    expect(parseHeaderDate("Component")).toBeNull();
  });
});

describe("sample data", () => {
  it("is recognised only while nothing else is saved", async () => {
    const { isOnlySample, loadSample } = await import("../src/lib/storage");
    const sample = loadSample();
    expect(isOnlySample(sample)).toBe(true);
    expect(isOnlySample([])).toBe(false);
    const own: Result = { ...sample[0], clinicName: "Test Clinic" };
    expect(isOnlySample([...sample, own])).toBe(false);
  });
});
