// The hospital import review: how far back to bring results in, and the
// counts shown on the summary.
import type { ImportRow } from "./importRows";

export type Range = "1y" | "2y" | "5y" | "all";

export const RANGES: { id: Range; label: string; years: number | null }[] = [
  { id: "1y", label: "1 year", years: 1 },
  { id: "2y", label: "2 years", years: 2 },
  { id: "5y", label: "5 years", years: 5 },
  { id: "all", label: "Everything", years: null },
];

// nofr shows five-year trends, so five years is the starting choice.
export const DEFAULT_RANGE: Range = "5y";

// The first date (YYYY-MM-DD) inside the range, or "" for everything.
export function rangeStart(range: Range, today = new Date()): string {
  const years = RANGES.find((r) => r.id === range)?.years ?? null;
  if (years === null) return "";
  const d = new Date(today);
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

// Ticks every result inside the range that isn't saved yet, and unticks the rest.
export function applyRange(rows: ImportRow[], range: Range, today = new Date()): ImportRow[] {
  const start = rangeStart(range, today);
  return rows.map((r) => ({ ...r, include: !r.duplicate && r.reportDate >= start }));
}

export type LabCounts = {
  total: number;
  ticked: number;
  saved: number; // already in nofr
  leftOut: number; // new, but not ticked (outside the range or unticked by hand)
  markers: number; // markers with at least one ticked result
  first: string | null; // earliest ticked date
  last: string | null; // latest ticked date
};

export function labCounts(rows: ImportRow[]): LabCounts {
  const ticked = rows.filter((r) => r.include);
  const saved = rows.filter((r) => r.duplicate).length;
  const dates = ticked.map((r) => r.reportDate).filter(Boolean).sort();
  return {
    total: rows.length,
    ticked: ticked.length,
    saved,
    leftOut: rows.length - ticked.length - saved,
    markers: new Set(ticked.map((r) => r.markerName)).size,
    first: dates[0] ?? null,
    last: dates[dates.length - 1] ?? null,
  };
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

// "Save 38 results and 2 medications", "Save 2 medications", or "Nothing to save".
export function saveLabel(results: number, meds: number): string {
  const parts = [results && plural(results, "result"), meds && plural(meds, "medication")].filter(Boolean);
  return parts.length ? `Save ${parts.join(" and ")}` : "Nothing to save";
}

// "Mar 2024"
export function monthYear(date: string): string {
  const [y, m] = date.split("-").map(Number);
  if (!y || !m) return date;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
