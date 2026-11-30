// Reads a "Result Trends" lab report: tables with a "Component" column and one
// column per test date. Each component cell holds the marker name, then
// "Normal Range: ..." (often wrapped over two lines). Value cells hold the value
// and unit, sometimes wrapped, with a "High"/"Low" badge underneath.
//
// This file only works on positioned text and ruled lines, so it can be tested
// without a PDF. pdfImport.ts pulls those out of the PDF with pdf.js.

export type TextBox = { str: string; x: number; y: number; w: number }; // PDF points, y grows upward
export type HRule = { x0: number; x1: number; y: number }; // thin horizontal line
export type Frame = { x0: number; x1: number; y0: number; y1: number }; // large box, e.g. a table border
export type PageContent = { items: TextBox[]; rules: HRule[]; frames: Frame[] };

export type TrendRow = {
  markerName: string; // as printed, tidied
  reportDate: string; // YYYY-MM-DD
  value: number;
  valueText: string; // as printed, e.g. "<0.5"
  unit: string;
  rangeText: string; // as printed, e.g. "100 - 199 mg/dL"; "" when the row has none
  referenceLow: number | null;
  referenceHigh: number | null;
  flag: string; // "High", "Low", ... or "" when not flagged
};

export type TrendParse = {
  recognized: boolean; // found at least one Component/date header
  rows: TrendRow[];
  unreadable: string[]; // cells with no number, e.g. "Negative"
};

const FLAGS = new Set(["High", "Low", "Abnormal", "Critical", "H", "L", "HH", "LL", "Critical High", "Critical Low"]);
const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};
const NUM = String.raw`-?\d+(?:\.\d+)?`;

// "Sep 25, 2021" -> "2021-09-25". Null if it isn't a date.
export function parseHeaderDate(s: string): string | null {
  const m = s.trim().match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})$/);
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase()];
  if (!mon) return null;
  return `${m[3]}-${mon}-${m[2].padStart(2, "0")}`;
}

// Joins wrapped lines back together: "mg/" + "dL" -> "mg/dL".
export function tidy(s: string): string {
  return s.replace(/\s+/g, " ").replace(/(\S)\/ (\S)/g, "$1/$2").trim();
}

// "100 - 199 mg/dL" -> 100..199; "<200 mg/dL" -> ..200; "Greater than >=90" -> 90..
export function parseRange(text: string): { low: number | null; high: number | null; unit: string } {
  const t = tidy(text);
  let m = t.match(new RegExp(`(${NUM})\\s*(?:-|–|to)\\s*(${NUM})\\s*(.*)$`));
  if (m) return { low: Number(m[1]), high: Number(m[2]), unit: m[3].trim() };
  m = t.match(new RegExp(`(?:<=|≤|<|less than(?: or equal to)?)\\s*(${NUM})\\s*(.*)$`, "i"));
  if (m) return { low: null, high: Number(m[1]), unit: m[2].trim() };
  m = t.match(new RegExp(`(?:>=|≥|>|greater than(?: or equal to)?)\\s*(${NUM})\\s*(.*)$`, "i"));
  if (m) return { low: Number(m[1]), high: null, unit: m[2].trim() };
  return { low: null, high: null, unit: "" };
}

// "143 mmol/L" -> 143, "mmol/L". Null when there is no leading number.
export function parseValue(text: string): { value: number; unit: string } | null {
  const m = tidy(text).match(new RegExp(`^(?:<=|>=|<|>|≤|≥)?\\s*(${NUM})\\s*(.*)$`));
  if (!m) return null;
  return { value: Number(m[1]), unit: m[2].trim() };
}

function byReadingOrder(a: TextBox, b: TextBox): number {
  return Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.x - b.x;
}

function joinText(items: TextBox[]): string {
  return tidy([...items].sort(byReadingOrder).map((i) => i.str).join(" "));
}

const isCaption = (s: string) => /\(Table \d+ of \d+\)/i.test(s);

export function parsePage(page: PageContent): TrendParse {
  const items = page.items.filter((i) => i.str.trim() !== "");
  const headers = items.filter((i) => i.str.trim() === "Component").sort((a, b) => b.y - a.y);
  const out: TrendParse = { recognized: false, rows: [], unreadable: [] };

  headers.forEach((h, hi) => {
    const cols = items
      .filter((i) => Math.abs(i.y - h.y) < 3 && i !== h)
      .map((i) => ({ date: parseHeaderDate(i.str), x: i.x, cx: i.x + i.w / 2 }))
      .filter((c): c is { date: string; x: number; cx: number } => c.date !== null);
    if (cols.length === 0) return;
    out.recognized = true;

    const compLimit = Math.min(...cols.map((c) => c.x)) - 20;
    const rightEdge = Math.max(...cols.map((c) => c.cx));

    // Where this table ends: its border box if there is one, else just above the next table.
    const next = headers[hi + 1];
    // (The tightest box around the header; a page-wide border box also contains it.)
    const frameBottom = Math.max(
      -Infinity,
      ...page.frames.filter((f) => f.x0 <= h.x && f.x1 >= rightEdge && f.y0 < h.y && f.y1 > h.y).map((f) => f.y0),
    );
    const bottom = Math.max(frameBottom, next ? next.y + 20 : -Infinity);
    const top = h.y - 3;

    const region = items.filter((i) => i.y < top && i.y > bottom && !isCaption(i.str));
    const comp = region.filter((i) => i.x < compLimit).sort(byReadingOrder);

    // Row bands, top to bottom, as [upper y, lower y).
    const bands: [number, number][] = [];
    const rules = page.rules
      .filter((r) => r.y < h.y && r.y > bottom && r.x0 <= compLimit && r.x1 >= rightEdge)
      .map((r) => r.y)
      .sort((a, b) => b - a);
    if (rules.length > 0) {
      // The first rule closes the header row.
      for (let k = 0; k < rules.length; k++) bands.push([rules[k], k + 1 < rules.length ? rules[k + 1] : bottom]);
    } else {
      // No ruled lines: a row starts on the line just above each "Normal Range".
      const starts: number[] = [];
      comp.forEach((c, k) => {
        if (/^Normal Range/i.test(c.str.trim()) && k > 0) starts.push(k - 1);
      });
      const tops = starts.map((k) => (k > 0 ? (comp[k].y + comp[k - 1].y) / 2 : top));
      tops.forEach((t, k) => bands.push([t, k + 1 < tops.length ? tops[k + 1] : bottom]));
    }

    for (const [upper, lower] of bands) {
      const inBand = region.filter((i) => i.y < upper && i.y >= lower);
      const label = joinText(inBand.filter((i) => i.x < compLimit));
      if (!label) continue;
      const split = label.split(/Normal Range:?/i);
      const markerName = tidy(split[0]);
      if (!markerName) continue;
      const rangeText = tidy(split.slice(1).join(" "));
      const range = parseRange(rangeText);

      cols.forEach((col, ci) => {
        const cell = inBand.filter((i) => {
          if (i.x < compLimit) return false;
          const cx = i.x + i.w / 2;
          let best = 0;
          cols.forEach((c, k) => {
            if (Math.abs(c.cx - cx) < Math.abs(cols[best].cx - cx)) best = k;
          });
          return best === ci;
        });
        if (cell.length === 0) return; // no test that day
        const flags = cell.filter((i) => FLAGS.has(i.str.trim()));
        const valueText = joinText(cell.filter((i) => !FLAGS.has(i.str.trim())));
        if (!valueText) return;
        const parsed = parseValue(valueText);
        if (!parsed) {
          out.unreadable.push(`${markerName} ${col.date}: ${valueText}`);
          return;
        }
        out.rows.push({
          markerName,
          reportDate: col.date,
          value: parsed.value,
          valueText,
          unit: parsed.unit || range.unit,
          rangeText,
          referenceLow: range.low,
          referenceHigh: range.high,
          flag: flags.map((f) => f.str.trim()).join(" "),
        });
      });
    }
  });
  return out;
}

export function parseResultTrends(pages: PageContent[]): TrendParse {
  const all: TrendParse = { recognized: false, rows: [], unreadable: [] };
  for (const p of pages) {
    const r = parsePage(p);
    all.recognized ||= r.recognized;
    all.rows.push(...r.rows);
    all.unreadable.push(...r.unreadable);
  }
  return all;
}
