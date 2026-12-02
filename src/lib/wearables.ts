// Daily wearable summaries read from Health Connect (Android) or Apple Health (iPhone).
// Only one small summary per day is kept (no raw heart-rate streams):
//   users/{uid}/wearables/{YYYY-MM-DD}
import { todayIso } from "./lifestyle";

export type WearableDay = {
  date: string; // YYYY-MM-DD, local day, also the document id
  steps: number | null;
  sleepMinutes: number | null; // time asleep for the night that ended on this day
  restingHr: number | null; // bpm
  hrvMs: number | null; // RMSSD on Android
  weightKg: number | null;
  bpSystolic: number | null; // mmHg, day average
  bpDiastolic: number | null;
  glucoseMgDl: number | null; // day average
};

export const WEARABLE_FIELDS = [
  "steps",
  "sleepMinutes",
  "restingHr",
  "hrvMs",
  "weightKg",
  "bpSystolic",
  "bpDiastolic",
  "glucoseMgDl",
] as const;
export type WearableField = (typeof WEARABLE_FIELDS)[number];

// Upper limits, shared with the Firestore rules. Anything outside is treated as a bad reading.
export const WEARABLE_LIMITS: Record<WearableField, number> = {
  steps: 200000,
  sleepMinutes: 1440,
  restingHr: 250,
  hrvMs: 500,
  weightKg: 500,
  bpSystolic: 300,
  bpDiastolic: 250,
  glucoseMgDl: 1000,
};

export const emptyDay = (date: string): WearableDay => ({
  date,
  steps: null,
  sleepMinutes: null,
  restingHr: null,
  hrvMs: null,
  weightKg: null,
  bpSystolic: null,
  bpDiastolic: null,
  glucoseMgDl: null,
});

// The shapes the health plugin returns (only the parts used here).
export type DayBucket = { startDate: string; value: number };
export type Sample = {
  startDate: string;
  endDate: string;
  value: number;
  sourceId?: string;
  sourceName?: string;
  stages?: { stage: string; durationMinutes: number }[];
  systolic?: number;
  diastolic?: number;
};

export const localDay = (iso: string): string => todayIso(new Date(iso));

const round = (n: number, places = 0) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

function averageByDay(samples: { day: string; value: number }[]): Map<string, number> {
  const sums = new Map<string, { total: number; n: number }>();
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const t = sums.get(s.day) ?? { total: 0, n: 0 };
    t.total += s.value;
    t.n += 1;
    sums.set(s.day, t);
  }
  return new Map([...sums].map(([d, t]) => [d, t.total / t.n]));
}

// Minutes actually asleep in one sleep session. Uses the stages when the
// watch app wrote them, otherwise the whole session.
export function asleepMinutes(s: Sample): number {
  if (s.stages && s.stages.length) {
    return s.stages
      .filter((st) => st.stage !== "awake" && st.stage !== "inBed")
      .reduce((sum, st) => sum + st.durationMinutes, 0);
  }
  return s.value;
}

// Sleep counts toward the day the person woke up. When two apps both
// recorded the same night, the larger total wins instead of adding them up.
export function sleepByDay(sessions: Sample[]): Map<string, number> {
  const perSource = new Map<string, Map<string, number>>();
  for (const s of sessions) {
    const day = localDay(s.endDate);
    const src = s.sourceId || s.sourceName || "unknown";
    const bySrc = perSource.get(day) ?? new Map<string, number>();
    bySrc.set(src, (bySrc.get(src) ?? 0) + asleepMinutes(s));
    perSource.set(day, bySrc);
  }
  return new Map([...perSource].map(([day, bySrc]) => [day, Math.max(...bySrc.values())]));
}

export type RawHealthData = {
  steps?: DayBucket[];
  restingHr?: Sample[];
  weight?: Sample[];
  sleep?: Sample[];
  hrv?: Sample[];
  bloodPressure?: Sample[];
  glucose?: Sample[];
};

// Turns what the phone returned into one summary per day, newest last.
// Days with nothing in them are left out.
export function summarizeDays(raw: RawHealthData): WearableDay[] {
  const days = new Map<string, WearableDay>();
  const put = (day: string, field: WearableField, value: number) => {
    if (!Number.isFinite(value) || value < 0 || value > WEARABLE_LIMITS[field]) return;
    const d = days.get(day) ?? emptyDay(day);
    d[field] = value;
    days.set(day, d);
  };

  for (const b of raw.steps ?? []) if (b.value > 0) put(localDay(b.startDate), "steps", round(b.value));
  for (const [day, m] of sleepByDay(raw.sleep ?? [])) if (m > 0) put(day, "sleepMinutes", round(m));
  const avg = (list: Sample[] | undefined, pick: (s: Sample) => number | undefined) =>
    averageByDay(
      (list ?? [])
        .map((s) => ({ day: localDay(s.startDate), value: pick(s) ?? NaN }))
        .filter((s) => Number.isFinite(s.value)),
    );
  const positive = (s: Sample) => (s.value > 0 ? s.value : undefined);
  for (const [day, v] of avg(raw.restingHr, positive)) put(day, "restingHr", round(v));
  for (const [day, v] of avg(raw.weight, positive)) put(day, "weightKg", round(v, 1));
  for (const [day, v] of avg(raw.hrv, (s) => s.value)) put(day, "hrvMs", round(v));
  for (const [day, v] of avg(raw.bloodPressure, (s) => s.systolic)) put(day, "bpSystolic", round(v));
  for (const [day, v] of avg(raw.bloodPressure, (s) => s.diastolic)) put(day, "bpDiastolic", round(v));
  for (const [day, v] of avg(raw.glucose, (s) => s.value)) put(day, "glucoseMgDl", round(v));

  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function hasAnyValue(d: WearableDay): boolean {
  return WEARABLE_FIELDS.some((f) => d[f] !== null);
}

// Short lines for the latest day, e.g. "Steps: 8,412".
export function wearableLines(d: WearableDay): string[] {
  const lines: string[] = [];
  if (d.steps !== null) lines.push(`Steps: ${d.steps.toLocaleString("en-US")}`);
  if (d.sleepMinutes !== null) lines.push(`Sleep: ${Math.floor(d.sleepMinutes / 60)} h ${d.sleepMinutes % 60} min`);
  if (d.restingHr !== null) lines.push(`Resting heart rate: ${d.restingHr} bpm`);
  if (d.hrvMs !== null) lines.push(`HRV: ${d.hrvMs} ms`);
  if (d.weightKg !== null) lines.push(`Weight: ${(Math.round((d.weightKg / 0.45359237) * 10) / 10).toFixed(1)} lb`);
  if (d.bpSystolic !== null && d.bpDiastolic !== null) lines.push(`Blood pressure: ${d.bpSystolic}/${d.bpDiastolic}`);
  if (d.glucoseMgDl !== null) lines.push(`Glucose: ${d.glucoseMgDl} mg/dL`);
  return lines;
}

export function latestDay(list: WearableDay[]): WearableDay | null {
  const withData = list.filter(hasAnyValue).sort((a, b) => a.date.localeCompare(b.date));
  return withData.length ? withData[withData.length - 1] : null;
}

// How far back to read. The first sync reaches back as far as the phone
// allows; later syncs only refresh the last few days.
export const FIRST_SYNC_DAYS = 730;
export const NO_HISTORY_DAYS = 30;
export const REFRESH_DAYS = 7;

// lastSync is the YYYY-MM-DD of the last good sync. After a long gap, a refresh
// goes back to two days before it so nothing in between is missed.
export function syncStart(now: Date, lastSync: string | null, historyAllowed: boolean): Date {
  const back = (from: Date, days: number) => {
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - days);
    return d;
  };
  const max = back(now, historyAllowed ? FIRST_SYNC_DAYS : NO_HISTORY_DAYS);
  if (!lastSync) return max;
  const [y, m, dd] = lastSync.split("-").map(Number);
  const gapStart = back(new Date(y, m - 1, dd), 2);
  const start = new Date(Math.min(back(now, REFRESH_DAYS).getTime(), gapStart.getTime()));
  return start < max ? max : start;
}

// The items shown as trends on Home. Blood pressure is charted by its top number
// and shown as top/bottom.
export type WearableMetric = { field: WearableField; label: string; unit: string; show: (d: WearableDay) => string };

const hm = (m: number) => `${Math.floor(m / 60)}h ${m % 60}m`;
export const WEARABLE_METRICS: WearableMetric[] = [
  { field: "steps", label: "Steps", unit: "steps", show: (d) => (d.steps ?? 0).toLocaleString("en-US") },
  { field: "sleepMinutes", label: "Sleep", unit: "", show: (d) => hm(d.sleepMinutes ?? 0) },
  { field: "restingHr", label: "Resting heart rate", unit: "bpm", show: (d) => String(d.restingHr) },
  { field: "hrvMs", label: "HRV", unit: "ms", show: (d) => String(d.hrvMs) },
  { field: "weightKg", label: "Weight", unit: "kg", show: (d) => String(d.weightKg) },
  { field: "bpSystolic", label: "Blood pressure", unit: "mmHg", show: (d) => `${d.bpSystolic}/${d.bpDiastolic ?? "–"}` },
  { field: "glucoseMgDl", label: "Glucose", unit: "mg/dL", show: (d) => String(d.glucoseMgDl) },
];

export type SeriesPoint = { date: string; value: number };

// Days that have this item, oldest first. With sinceDays, only that many days back from `today`.
export function seriesFor(days: WearableDay[], field: WearableField, sinceDays?: number, today = todayIso()): SeriesPoint[] {
  let from = "";
  if (sinceDays !== undefined) {
    const [y, m, d] = today.split("-").map(Number);
    from = todayIso(new Date(y, m - 1, d - sinceDays + 1));
  }
  return days
    .filter((d) => d[field] !== null && d.date >= from)
    .map((d) => ({ date: d.date, value: d[field] as number }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function average(points: SeriesPoint[]): number | null {
  return points.length ? points.reduce((s, p) => s + p.value, 0) / points.length : null;
}
