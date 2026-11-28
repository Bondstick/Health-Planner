import { MARKERS, findMarker } from "./markers";
import type { Marker, Result, Status } from "./types";

// Results for one marker, oldest first, one per report date.
export function historyFor(results: Result[], markerName: string): Result[] {
  return results
    .filter((r) => r.markerName === markerName)
    .sort((a, b) => a.reportDate.localeCompare(b.reportDate));
}

export function latest(results: Result[], markerName: string): Result | undefined {
  const h = historyFor(results, markerName);
  return h[h.length - 1];
}

// In range, near edge (within 10% of a limit), or out of range.
export function statusOf(value: number, low: number, high: number): Status {
  if (value < low || value > high) return "Out of range";
  const nearHigh = value >= high * 0.9;
  const nearLow = low > 0 && value <= low * 1.1;
  return nearHigh || nearLow ? "Near edge" : "In range";
}

// Optimal vs. normal check for the latest value.
export function optimalLabel(value: number, m: Marker): string {
  if (value > m.optimalHigh) return "Above optimal range";
  if (value < m.optimalLow) return "Below optimal range";
  return "Within optimal range";
}

export function trendArrow(history: Result[]): "up" | "down" | "flat" {
  if (history.length < 2) return "flat";
  const prev = history[history.length - 2].value;
  const last = history[history.length - 1].value;
  if (last > prev) return "up";
  if (last < prev) return "down";
  return "flat";
}

// Radar: 3+ results that moved the same direction each time, and latest is near a limit.
export type RadarFlag = { markerName: string; reason: string };

export function radarFlags(results: Result[]): RadarFlag[] {
  const flags: RadarFlag[] = [];
  for (const m of MARKERS) {
    const h = historyFor(results, m.name);
    if (h.length < 3) continue;
    // Compare the oldest and newest of the last three results.
    const last3 = h.slice(-3).map((r) => r.value);
    const rising = last3[2] > last3[0];
    const falling = last3[2] < last3[0];
    if (!rising && !falling) continue;
    const latestResult = h[h.length - 1];
    const s = statusOf(latestResult.value, m.referenceLow, m.referenceHigh);
    if (s === "In range") continue;
    // Name the limit the latest value is closest to, so the wording matches the number.
    const edge = latestResult.value > (m.referenceLow + m.referenceHigh) / 2 ? "upper" : "lower";
    flags.push({
      markerName: m.name,
      reason: `${m.name} has ${rising ? "risen" : "fallen"} over its last 3 reports and is close to or beyond the ${edge} limit.`,
    });
  }
  return flags.slice(0, 3);
}

// Plain-language explanation, written as rules (no AI call needed).
export function explain(results: Result[], m: Marker): string {
  const h = historyFor(results, m.name);
  if (h.length === 0) return "No results yet.";
  const last = h[h.length - 1];
  const s = statusOf(last.value, m.referenceLow, m.referenceHigh);
  const first = h[0];
  const direction =
    last.value > first.value ? "higher" : last.value < first.value ? "lower" : "about the same";
  const statusText =
    s === "In range"
      ? "within the lab's normal range"
      : s === "Near edge"
        ? "close to the edge of the lab's normal range"
        : "outside the lab's normal range";
  return `Your latest ${m.name} is ${last.value} ${m.unit}, ${statusText}. Over ${h.length} reports it is ${direction} than when it started. ${m.plainNote}`;
}

// Three doctor questions, chosen from the status and trend (rules, not AI).
export function doctorQuestions(results: Result[], m: Marker): string[] {
  const h = historyFor(results, m.name);
  if (h.length === 0) return [];
  const last = h[h.length - 1];
  const s = statusOf(last.value, m.referenceLow, m.referenceHigh);
  const trend = trendArrow(h);
  const qs: string[] = [];
  if (s !== "In range") qs.push(`What does my latest ${m.name} result mean for me?`);
  if (trend === "up") qs.push(`Why has my ${m.name} been rising, and what could help?`);
  if (trend === "down") qs.push(`Why has my ${m.name} been falling, and should I check it again?`);
  qs.push(`When should I repeat the ${m.name} test?`);
  qs.push(`Is my ${m.name} in the range you'd like to see for me?`);
  return qs.slice(0, 3);
}

export function visitPrepItems(results: Result[]): { marker: Marker; questions: string[] }[] {
  return MARKERS.flatMap((m) => {
    const last = latest(results, m.name);
    if (!last) return [];
    const s = statusOf(last.value, m.referenceLow, m.referenceHigh);
    const flagged = s !== "In range" || radarFlags(results).some((f) => f.markerName === m.name);
    return flagged ? [{ marker: m, questions: doctorQuestions(results, m) }] : [];
  });
}

export { findMarker };
