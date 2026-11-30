// Reads a Labcorp "Patient Report": one collection date, and a table with the
// columns Test | Current Result and Flag | Previous Result and Date | Units |
// Reference Interval. A previous result marked "*" had a different range, given
// in a footnote: "* Previous Reference Interval: (Test: 30-100 ng/mL)".
import type { RawRow } from "./importRows";
import { parseRange, parseValue, tidy, type PageContent, type TextBox } from "./resultTrends";

const FLAGS = new Set(["High", "Low", "Abnormal", "Critical", "H", "L", "A", "Alert", "Critical High", "Critical Low"]);
const STOP = /^(Disclaimer|Icon Legend|Performing Labs|Patient Details|Comment|Please Note)\b|^\* Previous Reference Interval/i;

// "12/01/2023" -> "2023-12-01"
export function parseUsDate(s: string): string | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (!m) return null;
  return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

type Line = { y: number; items: TextBox[] };

function linesOf(items: TextBox[]): Line[] {
  const lines: Line[] = [];
  for (const it of [...items].filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l.y - it.y) < 4.5);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
  return lines;
}

const text = (items: TextBox[]) => tidy(items.map((i) => i.str).join(" "));

export type LabcorpParse = { recognized: boolean; rows: RawRow[]; unreadable: string[] };

export function parseLabcorp(pages: PageContent[]): LabcorpParse {
  const out: LabcorpParse = { recognized: false, rows: [], unreadable: [] };
  const all = pages.flatMap((p) => p.items);

  // Collection date: the first "Date Collected:" with a date to its right.
  let collected: string | null = null;
  for (const line of pages.flatMap((p) => linesOf(p.items))) {
    const i = line.items.findIndex((it) => /^Date Collected:?$/i.test(it.str.trim()));
    if (i >= 0 && line.items[i + 1]) collected = parseUsDate(line.items[i + 1].str);
    if (collected) break;
  }

  // Footnotes giving a previous result's own range, by test name.
  const previousRange = new Map<string, string>();
  for (const it of all) {
    const m = it.str.match(/Previous Reference Interval:\s*\((.+)\)/i);
    if (!m) continue;
    for (const part of m[1].split(";")) {
      const k = part.lastIndexOf(":");
      if (k > 0) previousRange.set(tidy(part.slice(0, k)).toLowerCase(), tidy(part.slice(k + 1)));
    }
  }

  for (const page of pages) {
    const lines = linesOf(page.items);
    lines.forEach((line, li) => {
      const find = (re: RegExp) => line.items.find((i) => re.test(i.str.trim()));
      const cur = find(/^Current Result and Flag$/i);
      const ref = find(/^Reference Interval$/i);
      const test = find(/^Test$/i);
      if (!cur || !ref || !test) return;
      out.recognized = true;
      const prev = find(/^Previous Result and Date$/i);
      const units = find(/^Units$/i);
      const edges = [cur.x - 10, prev ? prev.x - 10 : Infinity, units ? units.x - 10 : Infinity, ref.x - 10];
      const col = (x: number) => (x < edges[0] ? 0 : x < edges[1] ? 1 : x < edges[2] ? 2 : x < edges[3] ? 3 : 4);

      let last: RawRow[] = [];
      for (const row of lines.slice(li + 1)) {
        const rowText = text(row.items);
        if (STOP.test(rowText)) break;
        if (row.items.some((i) => /^Current Result and Flag$/i.test(i.str.trim()))) break;
        // Lab codes are printed as tiny superscripts ("01") next to the test name.
        const cells: TextBox[][] = [[], [], [], [], []];
        for (const it of row.items) {
          if (/^\d{1,2}$/.test(it.str.trim()) && it.w < 8) continue;
          cells[col(it.x)].push(it);
        }
        const name = text(cells[0]);
        const current = cells[1].filter((i) => !FLAGS.has(i.str.trim()));
        const flag = cells[1].filter((i) => FLAGS.has(i.str.trim())).map((i) => i.str.trim()).join(" ");
        const parsed = parseValue(text(current));
        // A wrapped test name continues on a line of its own, in line with the test column.
        if (!parsed && name && cells.slice(1).every((c) => c.length === 0) && last.length && Math.abs(cells[0][0].x - test.x) < 6) {
          for (const r of last) r.markerName = tidy(`${r.markerName} ${name}`);
          continue;
        }
        if (!name || Math.abs(cells[0][0].x - test.x) > 6) continue; // notes such as "Vitamin D Status"
        if (!parsed) {
          if (text(current)) out.unreadable.push(`${name}: ${text(current)}`);
          continue;
        }
        if (!collected) continue;
        const unit = text(cells[3]) || parsed.unit;
        const rangeText = text(cells[4]);
        const range = parseRange(rangeText);
        last = [{
          markerName: name,
          reportDate: collected,
          value: parsed.value,
          unit,
          rangeText: rangeText ? `${rangeText} ${unit}`.trim() : "",
          referenceLow: range.low,
          referenceHigh: range.high,
          flag,
        }];
        // Previous result: "23.4*  01/31/2023". The lab doesn't flag it, so its flag is unknown.
        const prevText = text(cells[2]);
        const pm = prevText.match(/^([<>]?=?\s*-?\d+(?:\.\d+)?)(\*)?\s+(\d{1,2}\/\d{1,2}\/\d{4})$/);
        if (pm) {
          const pDate = parseUsDate(pm[3]);
          const pRangeText = pm[2] ? previousRange.get(name.toLowerCase()) ?? "" : rangeText ? `${rangeText} ${unit}`.trim() : "";
          const pRange = parseRange(pRangeText);
          const pVal = parseValue(pm[1]);
          if (pDate && pVal) {
            last.push({
              markerName: name,
              reportDate: pDate,
              value: pVal.value,
              unit,
              rangeText: pRangeText,
              referenceLow: pRange.low,
              referenceHigh: pRange.high,
            });
          }
        }
        out.rows.push(...last);
      }
    });
  }
  return out;
}

// Reads a MyLabcorp "<Test> Trends" page: a "Table View" with the columns
// Date | Result | Reference Interval | Unit, one row per test date, and a
// "Low"/"High" badge between the date and the result.
export function parseLabcorpTrends(pages: PageContent[]): LabcorpParse {
  const out: LabcorpParse = { recognized: false, rows: [], unreadable: [] };
  for (const page of pages) {
    const lines = linesOf(page.items);
    // The test name comes from the page title, "Vitamin D, 25-Hydroxy Trends".
    const title = page.items.map((i) => i.str.trim().match(/^(.+?)\s+Trends$/)).find(Boolean);
    lines.forEach((line, li) => {
      const at = (re: RegExp) => line.items.find((i) => re.test(i.str.trim()));
      const date = at(/^Date$/i);
      const result = at(/^Result$/i);
      const ref = at(/^Reference Interval$/i);
      const unitH = at(/^Units?$/i);
      if (!date || !result || !ref || !unitH) return;
      if (!title) return;
      out.recognized = true;
      const name = tidy(title[1]);
      const edges = [result.x - 8, ref.x - 8, unitH.x - 8];
      for (const row of lines.slice(li + 1)) {
        const first = row.items[0];
        const reportDate = first ? parseUsDate(first.str) : null;
        if (!reportDate) break; // end of the table
        const cells: TextBox[][] = [[], [], [], []];
        for (const it of row.items) {
          const c = it.x < edges[0] ? 0 : it.x < edges[1] ? 1 : it.x < edges[2] ? 2 : 3;
          cells[c].push(it);
        }
        const flag = row.items.filter((i) => FLAGS.has(i.str.trim())).map((i) => i.str.trim()).join(" ");
        const parsed = parseValue(text(cells[1]));
        if (!parsed) {
          if (text(cells[1])) out.unreadable.push(`${name} ${reportDate}: ${text(cells[1])}`);
          continue;
        }
        const unit = text(cells[3]) || parsed.unit;
        const rangeText = text(cells[2]);
        const range = parseRange(rangeText);
        out.rows.push({
          markerName: name,
          reportDate,
          value: parsed.value,
          unit,
          rangeText: rangeText ? `${rangeText} ${unit}`.trim() : "",
          referenceLow: range.low,
          referenceHigh: range.high,
          flag,
        });
      }
    });
  }
  return out;
}
