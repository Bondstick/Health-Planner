// Core data shapes. Everything lives in the browser's local storage.

export type Marker = {
  name: string;
  unit: string;
  // Lab reference range (from the lab report).
  referenceLow: number;
  referenceHigh: number;
  // Optimal range. PLACEHOLDER values; verify against a clinical source before real use.
  optimalLow: number;
  optimalHigh: number;
  // Plain-language note shown in the UI.
  plainNote: string;
};

export type Result = {
  reportDate: string; // YYYY-MM-DD
  clinicName: string;
  markerName: string;
  value: number;
  unit: string;
  referenceLow: number;
  referenceHigh: number;
};

export type Status = "In range" | "Near edge" | "Out of range";
