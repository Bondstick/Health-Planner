import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdf } from "../src/lib/pdfImport";
import { parseLabcorp } from "../src/lib/labcorp";
import { parseResultTrends } from "../src/lib/resultTrends";
import { toImportRows, toResults } from "../src/lib/importRows";
import { resultStatus } from "../src/lib/analysis";
import { scrubText } from "../src/lib/scrub";
import { makeLabcorpPdf } from "./fixtures/labcorpPdf";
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
