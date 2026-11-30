// The user's own medication list, saved to their account (see cloud.ts).
// Reference only: not medical advice.

export type Medication = {
  id: string;
  name: string;
  dose: string; // e.g. "10 mg"
  frequency: string; // e.g. "once a day"
  startDate: string; // YYYY-MM-DD or ""
  stopDate: string; // YYYY-MM-DD or "" while still taking it
  reason: string; // what it's for
  notes: string;
};

// Longest value accepted for each text field. The Firestore rules use the same limits.
export const MED_LIMITS = { name: 100, dose: 60, frequency: 60, reason: 100, notes: 500 } as const;

export const EMPTY_MEDICATION: Medication = {
  id: "",
  name: "",
  dose: "",
  frequency: "",
  startDate: "",
  stopDate: "",
  reason: "",
  notes: "",
};

export function newMedicationId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Trims the fields and checks them. Returns the cleaned medication, or an error to show.
export function cleanMedication(m: Medication): { med: Medication } | { error: string } {
  const med: Medication = {
    id: m.id || newMedicationId(),
    name: m.name.trim(),
    dose: m.dose.trim(),
    frequency: m.frequency.trim(),
    startDate: m.startDate.trim(),
    stopDate: m.stopDate.trim(),
    reason: m.reason.trim(),
    notes: m.notes.trim(),
  };
  if (!med.name) return { error: "Please enter the medication name." };
  for (const k of Object.keys(MED_LIMITS) as (keyof typeof MED_LIMITS)[]) {
    if (med[k].length > MED_LIMITS[k]) return { error: `That ${k === "reason" ? "reason" : k} is too long.` };
  }
  if (med.startDate && !DATE.test(med.startDate)) return { error: "Please enter a valid start date." };
  if (med.stopDate && !DATE.test(med.stopDate)) return { error: "Please enter a valid stop date." };
  if (med.startDate && med.stopDate && med.stopDate < med.startDate) {
    return { error: "The stop date is before the start date." };
  }
  return { med };
}

function todayIso(today: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
}

// A medication is current until its stop date has passed.
export function isCurrent(m: Medication, today: Date = new Date()): boolean {
  return !m.stopDate || m.stopDate >= todayIso(today);
}

// Current first (newest start first), then past ones (most recently stopped first).
export function sortMedications(meds: Medication[], today: Date = new Date()): Medication[] {
  return [...meds].sort((a, b) => {
    const ca = isCurrent(a, today);
    const cb = isCurrent(b, today);
    if (ca !== cb) return ca ? -1 : 1;
    if (!ca && a.stopDate !== b.stopDate) return b.stopDate.localeCompare(a.stopDate);
    if (a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
    return a.name.localeCompare(b.name);
  });
}

// One line under the name, e.g. "10 mg · once a day · since 2024-03-01 · for blood pressure".
export function medicationSummary(m: Medication, today: Date = new Date()): string {
  const parts = [m.dose, m.frequency];
  if (isCurrent(m, today)) {
    if (m.startDate) parts.push(`since ${m.startDate}`);
  } else {
    parts.push(m.startDate ? `${m.startDate} to ${m.stopDate}` : `stopped ${m.stopDate}`);
  }
  if (m.reason) parts.push(`for ${m.reason}`);
  return parts.filter(Boolean).join(" · ");
}
