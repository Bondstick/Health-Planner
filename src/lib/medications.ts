// The user's own medication list, saved to their account (see cloud.ts).
// Reference only: not medical advice.

export type Medication = {
  id: string;
  name: string;
  dose: string; // e.g. "10 mg"
  frequency: string; // e.g. "once a day"
  notes: string;
  source?: string; // the hospital it was imported from (a HOSPITALS id), when it came from one
};

// Longest value accepted for each text field. The Firestore rules use the same limits.
export const MED_LIMITS = { name: 100, dose: 60, frequency: 60, notes: 500 } as const;

export const EMPTY_MEDICATION: Medication = { id: "", name: "", dose: "", frequency: "", notes: "" };

export function newMedicationId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Trims the fields and checks them. Returns the cleaned medication, or an error to show.
export function cleanMedication(m: Medication): { med: Medication } | { error: string } {
  const med: Medication = {
    id: m.id || newMedicationId(),
    name: m.name.trim(),
    dose: m.dose.trim(),
    frequency: m.frequency.trim(),
    notes: m.notes.trim(),
    ...(m.source ? { source: m.source } : {}),
  };
  if (!med.name) return { error: "Please enter the medication name." };
  for (const k of Object.keys(MED_LIMITS) as (keyof typeof MED_LIMITS)[]) {
    if (med[k].length > MED_LIMITS[k]) return { error: `That ${k} is too long.` };
  }
  return { med };
}

// Alphabetical by name.
export function sortMedications(meds: Medication[]): Medication[] {
  return [...meds].sort((a, b) => a.name.localeCompare(b.name));
}

// One line under the name, e.g. "10 mg · once a day".
export function medicationSummary(m: Medication): string {
  return [m.dose, m.frequency].filter(Boolean).join(" · ");
}
