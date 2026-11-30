import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdf } from "../src/lib/pdfImport";
import { parseLabcorp, parseLabcorpTrends } from "../src/lib/labcorp";
import { chartReadings } from "../src/lib/trends";
import { parseResultTrends } from "../src/lib/resultTrends";
import { toImportRows, toResults } from "../src/lib/importRows";
import { resultStatus } from "../src/lib/analysis";
import { scrubText } from "../src/lib/scrub";
import { makeLabcorpPdf, makeLabcorpTrendsPdf } from "./fixtures/labcorpPdf";
import type { Result } from "../src/lib/types";

const lib = pdfjs as unknown as typeof import("pdfjs-dist");
const read = async () => readPdf(await makeLabcorpPdf(), lib);

describe("Labcorp Patient Report", () => {
  it("is not taken for a Result Trends report", async () => {
    expect(parseResultTrends((await read()).pages).recognized).toBe(false);
  });

  it("reads current and previous results, each with its own range", async () => {
    const parsed = parseLabcorp((await read()).pages);
    expect(parsed.recognized).toBe(true);
    expect(parsed.rows).toEqual([
      { markerName: "Vitamin D, 25-Hydroxy", reportDate: "2026-03-05", value: 17.4, unit: "ng/mL", rangeText: "30-80 ng/mL", referenceLow: 30, referenceHigh: 80, flag: "Low" },
      { markerName: "Vitamin D, 25-Hydroxy", reportDate: "2025-01-31", value: 23.4, unit: "ng/mL", rangeText: "30-100 ng/mL", referenceLow: 30, referenceHigh: 100 },
      { markerName: "Ferritin", reportDate: "2026-03-05", value: 120, unit: "ng/mL", rangeText: "30-400 ng/mL", referenceLow: 30, referenceHigh: 400, flag: "" },
      { markerName: "Ferritin", reportDate: "2025-06-10", value: 98, unit: "ng/mL", rangeText: "30-400 ng/mL", referenceLow: 30, referenceHigh: 400 },
    ]);
  });

  it("keeps an unflagged previous result out of range when it is", async () => {
    const rows = toResults(toImportRows(parseLabcorp((await read()).pages).rows, [], "device"), "Labcorp") as Result[];
    const prev = rows.find((r) => r.markerName === "Vitamin D" && r.reportDate === "2025-01-31")!;
    expect(prev.flag).toBeUndefined();
    expect(resultStatus(prev)).toBe("Out of range");
    const cur = rows.find((r) => r.markerName === "Vitamin D" && r.reportDate === "2026-03-05")!;
    expect(cur.flag).toBe("Low");
  });
});

describe("text sent to the AI", () => {
  it("has no name, date of birth, age, address, phone or ID numbers", async () => {
    const sent = scrubText((await read()).text, "Jane Doe");
    for (const secret of ["Jane", "Doe", "02/14/1985", "1985", "90001234", "55500011", "MAPLE", "62701", "555-201-7788", "777123456XY0001", "Age"]) {
      expect(sent).not.toContain(secret);
    }
    expect(sent).toContain("17.4");
    expect(sent).toContain("30-80");
    expect(sent).toContain("03/05/2026");
    expect(sent).toContain("Vitamin D, 25-Hydroxy");
  });

  it("takes the name out of pasted text in any order", () => {
    const sent = scrubText("Patient: Jane Doe\nDOE, JANE  LDL 120 mg/dL on 11/28/2026\nPhone (555) 201-7788", "Jane Doe");
    expect(sent).not.toMatch(/jane|doe|201-7788/i);
    expect(sent).toContain("LDL 120 mg/dL on 11/28/2026");
  });
});

describe("MyLabcorp Trends page", () => {
  it("reads every dated result with its own range and flag", async () => {
    const pages = (await readPdf(await makeLabcorpTrendsPdf(), lib)).pages;
    expect(parseResultTrends(pages).recognized).toBe(false);
    expect(parseLabcorp(pages).recognized).toBe(false);
    const parsed = parseLabcorpTrends(pages);
    expect(parsed.rows.map((r) => [r.markerName, r.reportDate, r.value, r.rangeText, r.referenceLow, r.referenceHigh, r.flag])).toEqual([
      ["Ferritin", "2026-11-14", 150, "30-400 ng/mL", 30, 400, ""],
      ["Ferritin", "2026-08-07", 25, "30-400 ng/mL", 30, 400, "Low"],
      ["Ferritin", "2026-03-02", 18.5, "24.0-336.0 ng/mL", 24, 336, "Low"],
      ["Ferritin", "2025-03-02", 410, "24.0-336.0 ng/mL", 24, 336, "High"],
    ]);
  });

  it("is not taken for a Patient Report", async () => {
    expect(parseLabcorpTrends((await read()).pages).recognized).toBe(false);
  });
});

describe("chart readings", () => {
  it("keeps every reading in the last five years, two in one year included", () => {
    const r = (reportDate: string, value: number) => ({ reportDate, value }) as Result;
    const got = chartReadings([r("2026-11-14", 64.3), r("2019-01-01", 10), r("2023-01-31", 23.4), r("2023-12-01", 17.4), r("2021-11-15", 30)]);
    expect(got.map((h) => h.value)).toEqual([30, 23.4, 17.4, 64.3]);
  });
});
