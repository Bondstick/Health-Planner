import type { Marker, Result } from "./types";

// Trends are calculated here, from the stored numbers. No AI is used for these figures.

// Results from the three years up to and including the latest report date.
export function lastThreeYears(history: Result[]): Result[] {
  if (history.length === 0) return [];
  const latestDate = history[history.length - 1].reportDate; // history is oldest first
  const [y, m, d] = latestDate.split("-");
  const cutoff = `${Number(y) - 3}-${m}-${d}`;
  return history.filter((h) => h.reportDate >= cutoff);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// Trajectory: change over the last three years, and the average per year.
export function trajectory(history: Result[], m: Marker): string | null {
  const window = lastThreeYears(history);
  if (window.length < 2) return null;
  const first = window[0];
  const last = window[window.length - 1];
  const years = Math.max(1, (Date.parse(last.reportDate) - Date.parse(first.reportDate)) / (365.25 * 24 * 3600 * 1000));
  const change = round1(last.value - first.value);
  const perYear = round1(change / years);
  const direction = change > 0 ? "rose" : change < 0 ? "fell" : "held steady";
  if (change === 0) {
    return `${m.name} has held steady at ${last.value} ${m.unit} over the last ${Math.round(years)} years.`;
  }
  const sign = change > 0 ? "+" : "";
  return `${m.name} ${direction} from ${first.value} to ${last.value} ${m.unit} over the last ${Math.round(years)} years (${sign}${change}, about ${sign}${perYear} per year).`;
}

// Pearson correlation between two equal-length lists.
export function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

export type Lifestyle = { reportDate: string; zone2: number; fiber: number };

// Lifestyle sample rows: report_date, zone2_minutes_per_week, fiber_g_per_day.
export function parseLifestyle(csv: string): Lifestyle[] {
  return csv
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => {
      const [reportDate, zone2, fiber] = line.split(",");
      return { reportDate, zone2: Number(zone2), fiber: Number(fiber) };
    });
}

// Correlation over the last three years, matched by report date. Describes a pattern, not a cause.
export function correlation(
  history: Result[],
  m: Marker,
  lifestyle: Lifestyle[],
  pick: "zone2" | "fiber",
  label: string,
): string | null {
  const window = lastThreeYears(history);
  const pairs = window
    .map((h) => {
      const l = lifestyle.find((x) => x.reportDate === h.reportDate);
      return l ? { v: h.value, x: l[pick] } : null;
    })
    .filter((p): p is { v: number; x: number } => p !== null);
  const r = pearson(
    pairs.map((p) => p.x),
    pairs.map((p) => p.v),
  );
  if (r === null) return null;
  const strength = Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : "weak";
  const relation = r < 0 ? `Higher ${label} went with lower ${m.name}.` : `Higher ${label} went with higher ${m.name}.`;
  return `${label[0].toUpperCase() + label.slice(1)} and ${m.name}: a ${strength} pattern (r = ${r.toFixed(2)}, ${pairs.length} reports, sample data). ${relation} This shows a pattern, not a cause.`;
}
