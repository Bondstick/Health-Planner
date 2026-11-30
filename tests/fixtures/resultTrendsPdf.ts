// Builds a small made-up "Result Trends" PDF in the same layout as the clinic's
// export: a Component column, one column per date, ruled rows, wrapped ranges
// and units, and High/Low badges under the value. No real patient data.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type Cell = { lines: string[]; flag?: string };
export type FixtureRow = { name: string; range: string[]; cells: Record<number, Cell> };

export const DATES = ["Sep 25, 2021", "Jan 31, 2023", "Feb 22, 2025"];
const COL_X = [184, 266, 347];
// Rows are 41.4pt tall, and grow when the component text needs more lines.
const rowHeight = (r: FixtureRow) => Math.max(41.4, 13 * (1 + r.range.length) + 4);

export const ROWS: FixtureRow[] = [
  { name: "Glucose", range: ["Normal Range: 65 -", "99 mg/dL"], cells: { 0: { lines: ["92 mg/dL"] }, 2: { lines: ["104 mg/dL"], flag: "High" } } },
  { name: "Glucose", range: ["Normal Range: <100", "mg/dL"], cells: { 1: { lines: ["98 mg/dL"] } } },
  { name: "HDL", range: ["Normal Range: >39 mg/", "dL"], cells: { 0: { lines: ["38 mg/dL"], flag: "Low" }, 1: { lines: ["45 mg/dL"] } } },
  { name: "eGFR", range: ["Normal Range: Greater", "than >=90 mL/min/1.73", "m2"], cells: { 2: { lines: ["69 mL/min/1.73", "m2"], flag: "Low" } } },
  { name: "Albumin", range: ["Normal Range: 3.5 - 5.2", "g/dL"], cells: {} },
  { name: "LDL Calculated", range: ["Normal Range: 0 - 99", "mg/dL"], cells: { 0: { lines: ["161 mg/dL"], flag: "High" }, 2: { lines: ["88 mg/dL"] } } },
  { name: "Urine Protein", range: ["Normal Range: Negative"], cells: { 1: { lines: ["Negative"] } } },
];

export async function makeResultTrendsPdf(opts: { rules?: boolean } = {}): Promise<Uint8Array> {
  const rules = opts.rules ?? true;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const text = (s: string, x: number, y: number) => page.drawText(s, { x, y, size: 9, font });
  const line = (y: number) => page.drawLine({ start: { x: 48, y }, end: { x: 575, y }, thickness: 0.75, color: rgb(0.8, 0.8, 0.8) });

  text("Result Trends", 36, 716);
  text("Test Patient", 36, 681);
  text("Date of Birth: Jan 1, 1980", 118, 681);
  text("Sep 25, 2021 - Feb 22, 2025 (Table 1 of 1)", 48, 648);

  const headerY = 632;
  const tableTop = 643.45;
  const firstRule = 629;
  const tops: number[] = [];
  ROWS.reduce((top, r) => (tops.push(top), top - rowHeight(r)), firstRule);
  const tableBottom = tops[tops.length - 1] - rowHeight(ROWS[ROWS.length - 1]);
  if (rules) {
    page.drawRectangle({ x: 48, y: tableBottom, width: 528, height: tableTop - tableBottom, borderWidth: 0.75, borderColor: rgb(0.6, 0.6, 0.6) });
  }
  text("Component", 56, headerY);
  DATES.forEach((d, i) => text(d, COL_X[i], headerY));
  if (rules) line(firstRule);

  ROWS.forEach((row, k) => {
    const top = tops[k];
    const h = rowHeight(row);
    text(row.name, 56, top - 12);
    row.range.forEach((l, j) => text(l, 56, top - 25 - 13 * j));
    for (const [col, cell] of Object.entries(row.cells)) {
      const parts = [...cell.lines, ...(cell.flag ? [cell.flag] : [])];
      // Centre the value (and badge) vertically in the cell, as the clinic's PDF does.
      const mid = top - h / 2;
      const start = mid + ((parts.length - 1) * 13) / 2 - 3;
      cell.lines.forEach((l, j) => text(l, COL_X[Number(col)] + 1, start - 13 * j));
      if (cell.flag) text(cell.flag, COL_X[Number(col)] + 15, start - 13 * cell.lines.length);
    }
    if (rules && k < ROWS.length - 1) line(top - h);
  });
  return doc.save();
}
