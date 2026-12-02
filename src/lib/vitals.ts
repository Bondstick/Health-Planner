// Vitals: blood pressure, weight and resting heart rate, either typed in by the
// person (saved at users/{uid}/vitals/{id}) or synced from the phone (the daily
// wearable summaries). Height is saved once on the profile so BMI can be worked out.
// Weights are kept in kg and heights in cm; the screens show lb and feet/inches.
import { todayIso } from "./lifestyle";
import { emptyDay, type WearableDay } from "./wearables";

export type VitalType = "bp" | "weight" | "rhr";

export type VitalReading = {
  id: string;
  type: VitalType;
  date: string; // YYYY-MM-DD, local day
  time: string; // HH:MM, local time, "" when not given
  systolic: number | null; // mmHg
  diastolic: number | null;
  pulse: number | null; // bpm, optional with blood pressure
  weightKg: number | null;
  bpm: number | null; // resting heart rate
};

// Accepted ranges for typed readings. The Firestore rules use the same limits.
export const VITAL_LIMITS = {
  systolic: [60, 260],
  diastolic: [30, 160],
  pulse: [25, 250],
  weightLb: [44, 1100],
  bpm: [25, 250],
  heightCm: [50, 260],
} as const;

export const KG_PER_LB = 0.45359237;
export const kgToLb = (kg: number) => Math.round((kg / KG_PER_LB) * 10) / 10;
export const lbToKg = (lb: number) => Math.round(lb * KG_PER_LB * 100) / 100;

export const ftInToCm = (ft: number, inch: number) => Math.round((ft * 12 + inch) * 2.54 * 10) / 10;
export function cmToFtIn(cm: number): { ft: number; inch: number } {
  const total = Math.round(cm / 2.54);
  return { ft: Math.floor(total / 12), inch: total % 12 };
}
export const heightLabel = (cm: number) => {
  const { ft, inch } = cmToFtIn(cm);
  return `${ft}′ ${inch}″`;
};

export function bmiOf(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

export type Tone = "ok" | "watch" | "out";
export type Status = { label: string; tone: Tone };

// Blood pressure groups as the American Heart Association names them, in plain words.
export function bpStatus(s: number, d: number): Status {
  if (s >= 180 || d >= 120) return { label: "Very high", tone: "out" };
  if (s >= 140 || d >= 90) return { label: "High", tone: "out" };
  if (s >= 130 || d >= 80) return { label: "High", tone: "watch" };
  if (s >= 120) return { label: "Elevated", tone: "watch" };
  return { label: "Normal", tone: "ok" };
}

// What a blood pressure reading means, shown as the person types.
export function bpNote(s: number, d: number): string {
  const st = bpStatus(s, d);
  if (st.label === "Very high")
    return "This is very high. Rest 5 minutes and measure again. If it stays this high, or you have chest pain, shortness of breath, weakness or trouble speaking, call 911.";
  if (st.label === "Normal") return "This is in the normal range (under 120/80).";
  if (st.label === "Elevated") return `${s}/${d} is a little above normal. Normal is under 120/80. One reading isn't a diagnosis.`;
  return `${s}/${d} is above 130/80. One reading isn't a diagnosis, but if your readings stay here, talk to your doctor.`;
}

export function bmiStatus(bmi: number): Status {
  if (bmi < 18.5) return { label: "Below 18.5", tone: "watch" };
  if (bmi < 25) return { label: "Healthy range", tone: "ok" };
  if (bmi < 30) return { label: "Above 25", tone: "watch" };
  return { label: "30 or above", tone: "out" };
}

export function rhrStatus(bpm: number): Status {
  if (bpm < 40) return { label: "Low", tone: "watch" };
  if (bpm > 100) return { label: "High", tone: "watch" };
  return { label: "Normal", tone: "ok" };
}

const inRange = (v: number | null, [lo, hi]: readonly [number, number]) => v !== null && Number.isFinite(v) && v >= lo && v <= hi;

// Null when the reading is complete and in range, otherwise what's wrong.
export function readingProblem(r: VitalReading): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return "Pick a date.";
  if (r.date > todayIso()) return "The date can't be in the future.";
  if (r.time && !/^\d{2}:\d{2}$/.test(r.time)) return "Pick a time.";
  if (r.type === "bp") {
    if (!inRange(r.systolic, VITAL_LIMITS.systolic)) return "Enter the top number (60 to 260).";
    if (!inRange(r.diastolic, VITAL_LIMITS.diastolic)) return "Enter the bottom number (30 to 160).";
    if (r.systolic! <= r.diastolic!) return "The top number should be bigger than the bottom number.";
    if (r.pulse !== null && !inRange(r.pulse, VITAL_LIMITS.pulse)) return "Pulse should be between 25 and 250.";
  } else if (r.type === "weight") {
    if (r.weightKg === null || !inRange(kgToLb(r.weightKg), VITAL_LIMITS.weightLb)) return "Enter your weight in pounds.";
  } else if (!inRange(r.bpm, VITAL_LIMITS.bpm)) return "Enter your resting heart rate (25 to 250).";
  return null;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// The phone's daily summaries with the typed readings mixed in. On a day with
// typed readings, their average is used for that vital (what you typed wins).
export function mergeVitals(days: WearableDay[], readings: VitalReading[]): WearableDay[] {
  const out = new Map(days.map((d) => [d.date, { ...d }]));
  const byDay = new Map<string, VitalReading[]>();
  for (const r of readings) byDay.set(r.date, [...(byDay.get(r.date) ?? []), r]);
  for (const [date, list] of byDay) {
    const d = out.get(date) ?? emptyDay(date);
    const bp = list.filter((r) => r.type === "bp" && r.systolic !== null && r.diastolic !== null);
    if (bp.length) {
      d.bpSystolic = Math.round(avg(bp.map((r) => r.systolic!)));
      d.bpDiastolic = Math.round(avg(bp.map((r) => r.diastolic!)));
    }
    const wt = list.filter((r) => r.type === "weight" && r.weightKg !== null);
    if (wt.length) d.weightKg = Math.round(avg(wt.map((r) => r.weightKg!)) * 100) / 100;
    const hr = list.filter((r) => r.type === "rhr" && r.bpm !== null);
    if (hr.length) d.restingHr = Math.round(avg(hr.map((r) => r.bpm!)));
    out.set(date, d);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export type Latest = { date: string; time: string; source: "you" | "phone" };
export type LatestVitals = {
  bp: (Latest & { systolic: number; diastolic: number }) | null;
  weight: (Latest & { kg: number }) | null;
  rhr: (Latest & { bpm: number }) | null;
};

const newest = (list: VitalReading[]) =>
  [...list].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).pop() ?? null;

// The newest value of each vital and where it came from. A typed reading wins over
// the phone on the same day.
export function latestVitals(days: WearableDay[], readings: VitalReading[]): LatestVitals {
  const phone = <K extends keyof WearableDay>(k: K) =>
    [...days].filter((d) => d[k] !== null).sort((a, b) => a.date.localeCompare(b.date)).pop() ?? null;
  const pick = <T,>(typed: VitalReading | null, fromTyped: (r: VitalReading) => T, ph: WearableDay | null, fromPhone: (d: WearableDay) => T) => {
    if (typed && (!ph || typed.date >= ph.date)) return { date: typed.date, time: typed.time, source: "you" as const, ...fromTyped(typed) };
    if (ph) return { date: ph.date, time: "", source: "phone" as const, ...fromPhone(ph) };
    return null;
  };
  return {
    bp: pick(
      newest(readings.filter((r) => r.type === "bp")),
      (r) => ({ systolic: r.systolic!, diastolic: r.diastolic! }),
      [...days].filter((d) => d.bpSystolic !== null && d.bpDiastolic !== null).sort((a, b) => a.date.localeCompare(b.date)).pop() ?? null,
      (d) => ({ systolic: d.bpSystolic!, diastolic: d.bpDiastolic! }),
    ),
    weight: pick(newest(readings.filter((r) => r.type === "weight")), (r) => ({ kg: r.weightKg! }), phone("weightKg"), (d) => ({ kg: d.weightKg! })),
    rhr: pick(newest(readings.filter((r) => r.type === "rhr")), (r) => ({ bpm: r.bpm! }), phone("restingHr"), (d) => ({ bpm: d.restingHr! })),
  };
}

function daysAgo(today: string, n: number): string {
  const [y, m, d] = today.split("-").map(Number);
  return todayIso(new Date(y, m - 1, d - n + 1));
}

export type VitalsSummary = {
  bp: { systolic: number; diastolic: number; days: number; highDays: number } | null;
  weight: { kg: number; changeKg: number | null; since: string | null } | null;
  bmi: number | null;
  rhr: { bpm: number; days: number } | null;
};

// The last 30 days, from the merged daily values. Blood pressure counts a day as
// high when its average is 130/80 or above.
export function vitalsSummary(merged: WearableDay[], heightCm: number | null, today = todayIso(), span = 30): VitalsSummary {
  const recent = merged.filter((d) => d.date >= daysAgo(today, span) && d.date <= today);
  const bpDays = recent.filter((d) => d.bpSystolic !== null && d.bpDiastolic !== null);
  const wt = recent.filter((d) => d.weightKg !== null);
  const hr = recent.filter((d) => d.restingHr !== null);
  const lastWt = wt[wt.length - 1];
  return {
    bp: bpDays.length
      ? {
          systolic: Math.round(avg(bpDays.map((d) => d.bpSystolic!))),
          diastolic: Math.round(avg(bpDays.map((d) => d.bpDiastolic!))),
          days: bpDays.length,
          highDays: bpDays.filter((d) => d.bpSystolic! >= 130 || d.bpDiastolic! >= 80).length,
        }
      : null,
    weight: lastWt
      ? {
          kg: lastWt.weightKg!,
          changeKg: wt.length > 1 ? Math.round((lastWt.weightKg! - wt[0].weightKg!) * 100) / 100 : null,
          since: wt.length > 1 ? wt[0].date : null,
        }
      : null,
    bmi: lastWt && heightCm ? bmiOf(lastWt.weightKg!, heightCm) : null,
    rhr: hr.length ? { bpm: Math.round(avg(hr.map((d) => d.restingHr!))), days: hr.length } : null,
  };
}

export const hasVitals = (s: VitalsSummary) => Boolean(s.bp || s.weight || s.rhr);

// "↓ 3.6 lb" / "↑ 1.2 lb" / "no change".
export function weightChangeLabel(changeKg: number): string {
  const lb = Math.round((changeKg / KG_PER_LB) * 10) / 10;
  if (Math.abs(lb) < 0.1) return "No change";
  return `${lb < 0 ? "↓" : "↑"} ${Math.abs(lb).toFixed(1)} lb`;
}

// Short lines for the AI visit summary and the coach. Only numbers, no names or dates of birth.
export function vitalLines(s: VitalsSummary): string[] {
  const lines: string[] = [];
  if (s.bp)
    lines.push(
      `Blood pressure: average ${s.bp.systolic}/${s.bp.diastolic} mmHg over ${s.bp.days} ${s.bp.days === 1 ? "day" : "days"} in the last 30 days; ${s.bp.highDays} of those days at or above 130/80.`,
    );
  if (s.weight) {
    const change = s.weight.changeKg !== null ? `, ${weightChangeLabel(s.weight.changeKg).replace("↓", "down").replace("↑", "up").toLowerCase()} over the last 30 days` : "";
    lines.push(`Weight: ${kgToLb(s.weight.kg).toFixed(1)} lb${change}.`);
  }
  if (s.bmi !== null) lines.push(`BMI: ${s.bmi}.`);
  if (s.rhr) lines.push(`Resting heart rate: average ${s.rhr.bpm} bpm over the last 30 days.`);
  return lines;
}

// Blood pressure card for Doctor visit prep, from the 30-day home average.
// Bands follow the American Heart Association: no card under 120/80.
export type BpVisit = { value: string; detail: string; label: string; tone: Tone; questions: string[] };

export function bpVisit(s: VitalsSummary): BpVisit | null {
  if (!s.bp) return null;
  const { systolic: sys, diastolic: dia, days } = s.bp;
  const avgText = `${sys}/${dia}`;
  const value = avgText;
  const detail0 = `average of ${days} ${days === 1 ? "day" : "days"}`;
  const check = "Should I check my home blood pressure cuff against yours?";
  if (sys < 120 && dia < 80) return null;
  if (sys >= 140 || dia >= 90)
    return { value, label: "High", detail: detail0, tone: "out", questions: [`My home readings average ${avgText}, in the high range. What should our next step be?`, check, "How often should I measure, and when should I call you?"] };
  if (sys >= 130 || dia >= 80) {
    if (sys < 130 && dia === 80)
      return {
        value,
        label: "Bottom number at 80",
        detail: "edge of normal",
        tone: "watch",
        questions: [`My top number is ${sys < 120 ? "normal" : sys <= 121 ? "right at the 120 line" : "a little high"}, but my bottom number averages 80. Is that worth watching, or is it fine for me?`, check],
      };
    return { value, label: "Stage 1 range", detail: detail0, tone: "watch", questions: [`My home readings average ${avgText}, in the stage 1 range. Should we start with lifestyle changes, or talk about medication?`, check] };
  }
  return { value, label: "Elevated", detail: detail0, tone: "watch", questions: [`My home readings average ${avgText}, a little above normal. What would help keep it from rising?`, check] };
}

export function bpQuestions(s: VitalsSummary): string[] {
  return bpVisit(s)?.questions ?? [];
}
