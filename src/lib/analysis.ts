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

// Why a marker is on Doctor visit prep, in a few words. `label` is the coloured
// part ("Above range"), `detail` the plain part after it ("rising since 2021").
export type VisitTone = "out" | "watch" | "ok";
export type VisitReason = { label: string; detail: string; tone: VisitTone };

function outSide(r: Result): "above" | "below" | null {
  if (r.referenceHigh !== null && r.value > r.referenceHigh) return "above";
  if (r.referenceLow !== null && r.value < r.referenceLow) return "below";
  if (/high|^h$|>/i.test(r.flag ?? "")) return "above";
  if (/low|^l$|</i.test(r.flag ?? "")) return "below";
  return null;
}

// Within about 5% past the limit it crossed.
function justOutside(r: Result, side: "above" | "below"): boolean {
  const lim = side === "above" ? r.referenceHigh : r.referenceLow;
  if (lim === null || lim === 0) return false;
  return Math.abs(r.value - lim) / Math.abs(lim) <= 0.05;
}

const year = (d: string) => d.slice(0, 4);

// The first result of the latest run that kept moving the same way.
function streakStart(h: Result[]): { from: Result; steps: number; dir: "up" | "down" } | null {
  if (h.length < 2) return null;
  const last = h[h.length - 1];
  const prev = h[h.length - 2];
  if (last.value === prev.value) return null;
  const dir = last.value > prev.value ? "up" : "down";
  let i = h.length - 2;
  while (i > 0 && (dir === "up" ? h[i - 1].value < h[i].value : h[i - 1].value > h[i].value)) i--;
  return { from: h[i], steps: h.length - 1 - i, dir };
}

export function visitReason(h: Result[]): VisitReason {
  const last = h[h.length - 1];
  const s = resultStatus(last);
  const side = s === "Out of range" ? outSide(last) : null;
  const q = trendQuality(h);
  const streak = streakStart(h);
  const first = h[0];

  let detail = h.length === 1 ? "one result so far" : "";
  const earlierAllIn = h.length > 1 && h.slice(0, -1).every((r) => resultStatus(r) !== "Out of range");
  if (side && earlierAllIn) detail = `first time ${side === "above" ? "high" : "low"}`;
  else if (q === "improving" && h.length > 1) detail = `${last.value < first.value ? "down" : "up"} from ${formatValue(first.value, h)} in ${year(first.reportDate)}`;
  else if (streak) {
    const word = streak.dir === "up" ? "rising" : "falling";
    detail = `${word} since ${year(streak.from.reportDate)}`;
  }

  if (side) {
    const just = justOutside(last, side);
    const label = `${just ? "Just " + side : side === "above" ? "Above" : "Below"} range`;
    return { label: label[0].toUpperCase() + label.slice(1), detail, tone: just ? "watch" : "out" };
  }
  if (s === "Out of range") return { label: "Flagged by the lab", detail, tone: "out" };
  if (q === "improving" && h.length > 1) return { label: "Improving", detail, tone: "ok" };
  return { label: "Near the limit", detail, tone: "watch" };
}

// Marker-specific first questions. Keys are lower-case names with no punctuation.
type QCtx = { n: string; v: string; side: "above" | "below" | null; near: boolean };
const SPECIFIC: [string[], (c: QCtx) => string][] = [
  [["hba1c"], () => "Does that put me in the prediabetes range, and what would bring it down?"],
  [["glucose", "glucose fasting", "fasting glucose"], (c) => `Was the ${c.v} a fasting test? If so, should we look at it together with my HbA1c?`],
  [["ldl cholesterol", "ldl"], () => "What LDL target is right for me, given my other risks?"],
  [["hdl cholesterol", "hdl"], (c) => (c.side === "below" ? "What would help raise my HDL?" : "Is my HDL where you'd like it?")],
  [["triglycerides"], () => "Was that a fasting sample, and what would help bring it down?"],
  [["cholesterol total", "total cholesterol", "cholesterol"], () => "How does my total cholesterol fit with my LDL and HDL?"],
  [["alt", "ast"], () => "Could any of my medications, supplements or alcohol be playing a part?"],
  [["vitamin d"], (c) => (c.side === "below" || c.near ? "Should I take a supplement, and at what dose?" : "Should I change my vitamin D supplement dose?")],
  [["creatinine", "egfr", "bun", "urea nitrogen"], () => "What does this say about my kidney function? Should we check it again?"],
  [["tsh"], () => "Should we check my thyroid further, like a free T4?"],
  [["albumin"], () => "Is this worth rechecking, or could it be diet or hydration?"],
  [["potassium", "sodium", "chloride", "co2", "carbon dioxide"], () => "Could my medications or hydration explain it? Should we recheck?"],
  [["hemoglobin", "hematocrit", "ferritin", "iron"], () => "Could this mean low iron or anemia? Should we run more tests?"],
  [["vitamin b12", "b12"], () => "Should I take B12, and could any of my medications affect it?"],
];
const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function firstQuestion(h: Result[], name: string): string {
  const last = h[h.length - 1];
  const n = inSentence(name);
  const v = formatValue(last.value, h);
  const s = resultStatus(last);
  const side = s === "Out of range" ? outSide(last) : null;
  const first = h[0];
  const intro =
    h.length > 1 && first.value !== last.value
      ? `My ${n} went from ${formatValue(first.value, h)} to ${v} since ${year(first.reportDate)}.`
      : `My ${n} is ${v}${side ? `, ${justOutside(last, side) ? "a little " : ""}${side} the normal range` : ""}.`;
  const hit = SPECIFIC.find(([keys]) => keys.includes(keyOf(name)));
  if (hit) return `${intro} ${hit[1]({ n, v, side, near: s === "Near edge" })}`;
  if (side && justOutside(last, side)) return `${intro} Is that worth rechecking, or is it normal variation?`;
  if (side) return `${intro} What could cause a ${side === "above" ? "high" : "low"} ${n}, and does it need follow-up?`;
  return `${intro} It's close to the limit. Is that worth watching?`;
}

// Three doctor questions, chosen from the marker, the reading and the trend (rules, not AI).
export function doctorQuestions(results: Result[], m: Marker): string[] {
  const h = historyFor(results, m.name);
  if (h.length === 0) return [];
  const n = inSentence(m.name);
  const q = trendQuality(h);
  const trend = trendArrow(h);
  const qs = [firstQuestion(h, m.name)];
  if (q === "improving") qs.push(`What's likely helping my ${n}, and should I keep doing the same?`);
  else if (trend === "up") qs.push(`What could be pushing my ${n} up, and what could help?`);
  else if (trend === "down") qs.push(`What could be pulling my ${n} down, and what could help?`);
  qs.push(`When should I repeat the ${n} test?`);
  qs.push(`Is my ${n} in the range you'd like to see for me?`);
  return qs.slice(0, 3);
}

export function visitPrepItems(results: Result[]): { marker: Marker; questions: string[]; latest: Result; reason: VisitReason }[] {
  const flags = radarFlags(results);
  return allMarkers(results).flatMap((m) => {
    const h = historyFor(results, m.name);
    const last = h[h.length - 1];
    if (!last) return [];
    const s = resultStatus(last);
    // Out of range, on the watch list, or near a limit and not getting better.
    const flagged =
      s === "Out of range" ||
      flags.some((f) => f.markerName === m.name) ||
      (s === "Near edge" && !movingAwayFromLimit(h));
    return flagged ? [{ marker: m, questions: doctorQuestions(results, m), latest: last, reason: visitReason(h) }] : [];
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
