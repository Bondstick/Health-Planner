// The user's current habits. Each save is kept as a dated snapshot (one per day),
// so the app knows which habits were in place around each lab date.
// No daily logging and no wearables: just what the person says their habits are now.

export type Smoking = "" | "never" | "former" | "current";

export type Habits = {
  exerciseMinutes: number | null; // per week
  sleepHours: number | null; // per night
  smoking: Smoking;
  alcoholPerWeek: number | null; // drinks per week
  diet: string; // short free-text note
};

export type HabitSnapshot = Habits & { date: string }; // date is YYYY-MM-DD, also the document id

export const EMPTY_HABITS: Habits = { exerciseMinutes: null, sleepHours: null, smoking: "", alcoholPerWeek: null, diet: "" };

export const SMOKING_OPTIONS: { value: Smoking; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "never", label: "Never" },
  { value: "former", label: "Former" },
  { value: "current", label: "Current" },
];

// Limits shared with the Firestore rules.
export const HABIT_LIMITS = { exerciseMinutes: 3000, sleepHours: 24, alcoholPerWeek: 200, diet: 300 } as const;

export function todayIso(today: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
}

// Form text for a number field to a number, null when blank. NaN when it isn't a number.
function toNumber(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  return Number(t);
}

export type HabitsForm = { exerciseMinutes: string; sleepHours: string; smoking: Smoking; alcoholPerWeek: string; diet: string };

export function habitsToForm(h: Habits): HabitsForm {
  const s = (n: number | null) => (n === null ? "" : String(n));
  return { exerciseMinutes: s(h.exerciseMinutes), sleepHours: s(h.sleepHours), smoking: h.smoking, alcoholPerWeek: s(h.alcoholPerWeek), diet: h.diet };
}

// Checks the form. Returns the habits to save, or an error to show.
export function cleanHabits(f: HabitsForm): { habits: Habits } | { error: string } {
  const habits: Habits = {
    exerciseMinutes: toNumber(f.exerciseMinutes),
    sleepHours: toNumber(f.sleepHours),
    smoking: f.smoking,
    alcoholPerWeek: toNumber(f.alcoholPerWeek),
    diet: f.diet.trim(),
  };
  const checks: [keyof typeof HABIT_LIMITS, string][] = [
    ["exerciseMinutes", "exercise minutes"],
    ["sleepHours", "sleep hours"],
    ["alcoholPerWeek", "drinks per week"],
  ];
  for (const [k, label] of checks) {
    const v = habits[k] as number | null;
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > HABIT_LIMITS[k])) {
      return { error: `Please enter a number from 0 to ${HABIT_LIMITS[k]} for ${label}.` };
    }
  }
  if (habits.diet.length > HABIT_LIMITS.diet) return { error: "The diet note is too long." };
  if (!hasAnyHabit(habits)) return { error: "Fill in at least one habit." };
  return { habits };
}

export function hasAnyHabit(h: Habits): boolean {
  return h.exerciseMinutes !== null || h.sleepHours !== null || h.smoking !== "" || h.alcoholPerWeek !== null || h.diet !== "";
}

export function sameHabits(a: Habits, b: Habits): boolean {
  return (
    a.exerciseMinutes === b.exerciseMinutes &&
    a.sleepHours === b.sleepHours &&
    a.smoking === b.smoking &&
    a.alcoholPerWeek === b.alcoholPerWeek &&
    a.diet === b.diet
  );
}

export function sortSnapshots(list: HabitSnapshot[]): HabitSnapshot[] {
  return [...list].sort((a, b) => a.date.localeCompare(b.date));
}

export function latestSnapshot(list: HabitSnapshot[]): HabitSnapshot | null {
  const sorted = sortSnapshots(list);
  return sorted.length ? sorted[sorted.length - 1] : null;
}

const SMOKING_TEXT: Record<Exclude<Smoking, "">, string> = { never: "never smoked", former: "former smoker", current: "current smoker" };

// Plain lines for display and for the AI visit summary, e.g. "Exercise: 150 min a week".
export function habitLines(h: Habits): string[] {
  const out: string[] = [];
  if (h.exerciseMinutes !== null) out.push(`Exercise: ${h.exerciseMinutes} min a week`);
  if (h.sleepHours !== null) out.push(`Sleep: ${h.sleepHours} hours a night`);
  if (h.smoking) out.push(`Smoking: ${SMOKING_TEXT[h.smoking]}`);
  if (h.alcoholPerWeek !== null) out.push(`Alcohol: ${h.alcoholPerWeek} drinks a week`);
  if (h.diet) out.push(`Diet: ${h.diet}`);
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function monthYear(date: string): string {
  const [y, m] = date.split("-");
  return `${MONTHS[Number(m) - 1] ?? ""} ${y}`;
}

export type HabitChange = { date: string; label: string };

function numChange(name: string, unit: string, a: number | null, b: number | null): string | null {
  if (a === b) return null;
  if (a === null) return `${name} ${b} ${unit}`;
  if (b === null) return `${name} cleared`;
  return `${name} ${a} → ${b} ${unit}`;
}

// What changed at each snapshot compared with the one before it. The first snapshot is the
// starting point, so it has no change marker.
export function habitChanges(list: HabitSnapshot[]): HabitChange[] {
  const sorted = sortSnapshots(list);
  const out: HabitChange[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    const parts = [
      numChange("Exercise", "min/week", a.exerciseMinutes, b.exerciseMinutes),
      numChange("Sleep", "h/night", a.sleepHours, b.sleepHours),
      a.smoking !== b.smoking ? (b.smoking ? `Smoking: ${SMOKING_TEXT[b.smoking]}` : "Smoking cleared") : null,
      numChange("Alcohol", "drinks/week", a.alcoholPerWeek, b.alcoholPerWeek),
      a.diet !== b.diet ? (b.diet ? `Diet: ${b.diet.length > 40 ? b.diet.slice(0, 39) + "…" : b.diet}` : "Diet note cleared") : null,
    ].filter((p): p is string => p !== null);
    if (parts.length) out.push({ date: b.date, label: `${parts.join(", ")}, ${monthYear(b.date)}` });
  }
  return out;
}

// Where a date falls along a chart whose points are the given report dates (oldest first),
// as a fractional point index. Null when the date is outside the charted range.
export function chartPosition(reportDates: string[], date: string): number | null {
  if (reportDates.length < 2) return null;
  const first = reportDates[0];
  const last = reportDates[reportDates.length - 1];
  if (date < first || date > last) return null;
  for (let i = 0; i < reportDates.length - 1; i++) {
    const a = reportDates[i];
    const b = reportDates[i + 1];
    if (date >= a && date <= b) {
      const span = Date.parse(b) - Date.parse(a);
      return i + (span > 0 ? (Date.parse(date) - Date.parse(a)) / span : 0);
    }
  }
  return null;
}

// The same changes as habitChanges, in sentence form, e.g. "exercise went from 60 to 150 min/week".
function changePhrases(a: Habits, b: Habits): string[] {
  const num = (name: string, unit: string, x: number | null, y: number | null): string | null => {
    if (x === y || x === null || y === null) return null; // need a before and after value
    return `${name} went from ${x} to ${y} ${unit}`;
  };
  return [
    num("exercise", "min/week", a.exerciseMinutes, b.exerciseMinutes),
    num("sleep", "hours/night", a.sleepHours, b.sleepHours),
    a.smoking && b.smoking && a.smoking !== b.smoking ? `smoking changed from ${SMOKING_TEXT[a.smoking]} to ${SMOKING_TEXT[b.smoking]}` : null,
    num("alcohol", "drinks/week", a.alcoholPerWeek, b.alcoholPerWeek),
    a.diet !== b.diet && b.diet ? `diet changed to "${b.diet.length > 40 ? b.diet.slice(0, 39) + "…" : b.diet}"` : null,
  ].filter((p): p is string => p !== null);
}

type Reading = { reportDate: string; value: number };

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// For each habit change, compares the last lab result on or before it with the first result
// after it. Only changes with a reading on both sides are included. This describes timing
// (an association), never a cause.
export function habitCorrelations(history: Reading[], markerName: string, unit: string, list: HabitSnapshot[]): string[] {
  const sorted = sortSnapshots(list);
  const readings = [...history].sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  const out: string[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const phrases = changePhrases(sorted[i - 1], sorted[i]);
    if (phrases.length === 0) continue;
    const date = sorted[i].date;
    const before = [...readings].reverse().find((r) => r.reportDate <= date);
    const after = readings.find((r) => r.reportDate > date);
    if (!before || !after) continue;
    const diff = round1(after.value - before.value);
    const moved = diff === 0 ? `stayed at ${after.value} ${unit}` : `${diff < 0 ? "fell" : "rose"} ${Math.abs(diff)} ${unit} (${before.value} → ${after.value})`;
    const habit = phrases.join(" and ");
    out.push(
      `${markerName} ${moved} from ${monthYear(before.reportDate)} to ${monthYear(after.reportDate)}, after ${habit} in ${monthYear(date)}.`,
    );
  }
  return out;
}
