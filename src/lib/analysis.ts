import { allMarkers, findMarker } from "./markers";
import { trajectory } from "./trends";
import type { Marker, Result, Status } from "./types";

export { decimalsFor, formatValue } from "./format";
import { formatValue } from "./format";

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
// A missing limit (for example "<200" has no low end) is never crossed.
export function statusOf(value: number, low: number | null, high: number | null): Status {
  if ((low !== null && value < low) || (high !== null && value > high)) return "Out of range";
  const nearHigh = high !== null && value >= high * 0.9;
  const nearLow = low !== null && low > 0 && value <= low * 1.1;
  return nearHigh || nearLow ? "Near edge" : "In range";
}

// Status of one result against its own range. When the report carried the
// lab's flags, those win: a flagged result is out of range, and an unflagged
// one is at most near the edge (labs round, and "<200" vs 200 is a judgement).
export function resultStatus(r: Result): Status {
  if (r.flag) return "Out of range";
  const s = statusOf(r.value, r.referenceLow, r.referenceHigh);
  if (r.flag === "" && s === "Out of range") return "Near edge";
  return s;
}

// Optimal vs. normal check for the latest value. Null when the marker has no optimal range.
export function optimalLabel(value: number, m: Marker): string | null {
  if (m.optimalLow === undefined || m.optimalHigh === undefined) return null;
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

// Marker names inside a sentence: "my glucose", "my vitamin D", but "my HbA1c"
// and "my LDL cholesterol" keep their capitals.
export function inSentence(name: string): string {
  const [first, ...rest] = name.split(" ");
  return /^[A-Z][a-z]+$/.test(first) ? [first.toLowerCase(), ...rest].join(" ") : name;
}

// The limit the latest value is closest to, so the wording matches the number.
function nearestEdge(r: Result): "upper" | "lower" {
  const { referenceLow: lo, referenceHigh: hi } = r;
  if (lo !== null && hi !== null) return r.value > (lo + hi) / 2 ? "upper" : "lower";
  return hi !== null ? "upper" : "lower";
}

// True when the last two results moved away from the nearest limit (getting better).
export function movingAwayFromLimit(history: Result[]): boolean {
  if (history.length < 2) return false;
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  const edge = nearestEdge(last);
  return edge === "upper" ? last.value < prev.value : last.value > prev.value;
}

// Is the change since the first result healthy? "improving" when the value moved
// away from its nearest limit (or back toward the middle of the range), "worsening"
// when it moved toward or past it. Without a range we can't tell, so "unknown".
export type TrendQuality = "improving" | "worsening" | "stable" | "unknown";

export function trendQuality(history: Result[]): TrendQuality {
  if (history.length < 2) return "unknown";
  const first = history[0];
  const last = history[history.length - 1];
  if (last.value === first.value) return "stable";
  if (last.referenceLow === null && last.referenceHigh === null) return "unknown";
  const edge = nearestEdge(last);
  const rising = last.value > first.value;
  return (edge === "upper") === rising ? "worsening" : "improving";
}

// Watch list: 3+ results moving the same way, latest near or past a limit, and
// heading TOWARD that limit. A marker that is improving (for example LDL falling
// back under its upper limit) is never on the watch list.
export type RadarFlag = { markerName: string; reason: string };

export function radarFlags(results: Result[]): RadarFlag[] {
  const flags: RadarFlag[] = [];
  for (const m of allMarkers(results)) {
    const h = historyFor(results, m.name);
    if (h.length < 3) continue;
    // Compare the oldest and newest of the last three results.
    const last3 = h.slice(-3).map((r) => r.value);
    const rising = last3[2] > last3[0];
    const falling = last3[2] < last3[0];
    if (!rising && !falling) continue;
    const latestResult = h[h.length - 1];
    const s = resultStatus(latestResult);
    if (s === "In range") continue;
    const edge = nearestEdge(latestResult);
    if ((edge === "upper" && !rising) || (edge === "lower" && !falling)) continue;
    flags.push({
      markerName: m.name,
      reason: `${m.name}: ${rising ? "rising" : "falling"}, near ${edge} limit`,
    });
  }
  return flags.slice(0, 3);
}

// Plain-language explanation, written as rules (no AI call needed).
export function explain(results: Result[], m: Marker): string {
  const h = historyFor(results, m.name);
  if (h.length === 0) return "No results yet.";
  const last = h[h.length - 1];
  const s = resultStatus(last);
  const first = h[0];
  const direction =
    last.value > first.value ? "higher" : last.value < first.value ? "lower" : "about the same";
  const statusText =
    s === "In range"
      ? "within the lab's normal range"
      : s === "Near edge"
        ? "close to the edge of the lab's normal range"
        : "outside the lab's normal range";
  return `Your latest ${inSentence(m.name)} is ${formatValue(last.value, h)} ${last.unit}, ${statusText}. Over ${h.length} reports it is ${direction} than when it started. ${m.plainNote}`.trim();
}

// Three doctor questions, chosen from the status and trend (rules, not AI).
export function doctorQuestions(results: Result[], m: Marker): string[] {
  const h = historyFor(results, m.name);
  if (h.length === 0) return [];
  const last = h[h.length - 1];
  const s = resultStatus(last);
  const trend = trendArrow(h);
  const n = inSentence(m.name);
  const qs: string[] = [];
  if (s !== "In range") qs.push(`What does my latest ${n} result mean for me?`);
  if (trend === "up") qs.push(`Why has my ${n} been rising, and what could help?`);
  if (trend === "down") qs.push(`Why has my ${n} been falling, and should I check it again?`);
  qs.push(`When should I repeat the ${n} test?`);
  qs.push(`Is my ${n} in the range you'd like to see for me?`);
  return qs.slice(0, 3);
}

export function visitPrepItems(results: Result[]): { marker: Marker; questions: string[] }[] {
  const flags = radarFlags(results);
  return allMarkers(results).flatMap((m) => {
    const last = latest(results, m.name);
    if (!last) return [];
    const s = resultStatus(last);
    // Out of range, on the watch list, or near a limit and not getting better.
    const flagged =
      s === "Out of range" ||
      flags.some((f) => f.markerName === m.name) ||
      (s === "Near edge" && !movingAwayFromLimit(historyFor(results, m.name)));
    return flagged ? [{ marker: m, questions: doctorQuestions(results, m) }] : [];
  });
}

// Latest value, range, status and trend per marker, for the AI story and visit
// summary. Built-in markers first, then anything out of range or near the edge,
// then the rest, up to `max` (the AI endpoints take at most 12).
export type MarkerSummary = {
  name: string;
  unit: string;
  latest: number;
  date: string;
  low: number | null;
  high: number | null;
  status: Status;
  trend: string | null;
};

export function markerSummaries(results: Result[], max = 12): MarkerSummary[] {
  const rank = (m: Marker, s: Status) => (findMarker(m.name) ? 0 : s === "Out of range" ? 1 : s === "Near edge" ? 2 : 3);
  return allMarkers(results)
    .flatMap((m) => {
      const last = latest(results, m.name);
      if (!last) return [];
      const status = resultStatus(last);
      return [{ m, last, status, rank: rank(m, status) }];
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, max)
    .map(({ m, last, status }) => ({
      name: m.name,
      unit: last.unit,
      latest: last.value,
      date: last.reportDate,
      low: last.referenceLow,
      high: last.referenceHigh,
      status,
      trend: trajectory(historyFor(results, m.name), m),
    }));
}

export { findMarker };
