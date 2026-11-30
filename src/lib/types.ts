// Core data shapes. Results are saved in the user's Firebase account.

export type Marker = {
  name: string;
  unit: string;
  // Lab reference range (from the lab report).
  referenceLow: number | null;
  referenceHigh: number | null;
  // Optimal range. PLACEHOLDER values; verify against a clinical source before real use.
  // Only the built-in markers have one; markers found in imported reports do not.
  optimalLow?: number;
  optimalHigh?: number;
  // Plain-language note shown in the UI.
  plainNote: string;
};

export type Result = {
  reportDate: string; // YYYY-MM-DD
  clinicName: string;
  markerName: string;
  value: number;
  unit: string;
  // This result's own normal range, as printed on its report. One side can be
  // missing (for example "<200" has no low end). The same marker can carry
  // different ranges over the years, so the range is kept per result.
  referenceLow: number | null;
  referenceHigh: number | null;
  // The range as written on the report, for example "Greater than >=90 mL/min/1.73 m2".
  rangeText?: string;
  // The lab's own flag for this result ("High", "Low", ...). "" means the lab did not flag it.
  // Missing means the source had no flags (older data, typed-in values).
  flag?: string;
};

export type Status = "In range" | "Near edge" | "Out of range";
