// Turns rows read from a report (by the on-device parser or the AI fallback)
// into rows for the review table, then into saved results.
import { canonicalName, findMarker } from "./markers";
import { resultKey } from "./storage";
import type { Result } from "./types";

export type ImportRow = {
  include: boolean;
  duplicate: boolean; // already saved on this device
  reportDate: string;
  markerName: string; // the app's name for the marker
  printedName: string; // as the report wrote it
  value: string; // text, so the review table can edit it
  unit: string;
  rangeText: string;
  referenceLow: number | null;
  referenceHigh: number | null;
  flag: string;
  // False when the report gives no flag for this result at all (for example a
  // previous result quoted on a newer report), so a blank flag says nothing.
  flagKnown: boolean;
  // "device": read by the on-device parser, which sees every flag, so a blank
  // flag means the lab did not flag it. "ai" and "epic": a blank flag only means none was found.
  source: "device" | "ai" | "epic";
};

export type RawRow = {
  markerName: string;
  reportDate: string;
  value: number;
  unit: string;
  rangeText?: string;
  referenceLow: number | null;
  referenceHigh: number | null;
  flag?: string;
};

// One row per marker, date and value: repeats inside the file are dropped, and
// rows already saved are kept but unticked, so the person can see them.
export function toImportRows(rows: RawRow[], existing: Result[], source: ImportRow["source"]): ImportRow[] {
  const saved = new Set(existing.map(resultKey));
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  for (const r of rows) {
    const markerName = canonicalName(r.markerName);
    const key = resultKey({ markerName, reportDate: r.reportDate, value: r.value });
    if (seen.has(key)) continue;
    seen.add(key);
    const duplicate = saved.has(key);
    out.push({
      include: !duplicate,
      duplicate,
      reportDate: r.reportDate,
      markerName,
      printedName: r.markerName,
      value: String(r.value),
      unit: r.unit,
      rangeText: r.rangeText ?? "",
      referenceLow: r.referenceLow,
      referenceHigh: r.referenceHigh,
      flag: r.flag ?? "",
      flagKnown: r.flag !== undefined,
      source,
    });
  }
  return out.sort((a, b) => a.markerName.localeCompare(b.markerName) || a.reportDate.localeCompare(b.reportDate));
}

// Ticked rows -> results. Returns an error message instead when a row can't be saved.
export function toResults(rows: ImportRow[], clinicName: string): Result[] | string {
  const clinic = clinicName.trim();
  if (!clinic) return "Enter the clinic or lab name.";
  const out: Result[] = [];
  for (const r of rows) {
    if (!r.include) continue;
    const v = Number(r.value);
    if (r.value.trim() === "" || !Number.isFinite(v)) return `Check the value for ${r.markerName} on ${r.reportDate || "this report"}.`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.reportDate)) return `Enter a date for ${r.markerName}.`;
    // A built-in marker with no range on the report falls back to the app's range.
    const known = findMarker(r.markerName);
    const noRange = r.referenceLow === null && r.referenceHigh === null;
    out.push({
      reportDate: r.reportDate,
      clinicName: clinic,
      markerName: r.markerName,
      value: v,
      unit: r.unit || known?.unit || "",
      referenceLow: noRange && known ? known.referenceLow : r.referenceLow,
      referenceHigh: noRange && known ? known.referenceHigh : r.referenceHigh,
      ...(r.rangeText ? { rangeText: r.rangeText } : {}),
      ...(r.flag || (r.source === "device" && r.flagKnown) ? { flag: r.flag } : {}),
    });
  }
  if (out.length === 0) return "No results are ticked.";
  return out;
}
