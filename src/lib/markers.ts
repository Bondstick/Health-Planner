import type { Marker, Result } from "./types";

// PLACEHOLDER optimal ranges. Verify against your lab's report and a clinical source before real use.
export const MARKERS: Marker[] = [
  {
    name: "HbA1c",
    unit: "%",
    referenceLow: 4.0,
    referenceHigh: 5.6,
    optimalLow: 4.8,
    optimalHigh: 5.4,
    plainNote: "A three-month average of blood sugar.",
  },
  {
    name: "LDL cholesterol",
    unit: "mg/dL",
    referenceLow: 0,
    referenceHigh: 130,
    optimalLow: 0,
    optimalHigh: 100,
    plainNote: "Often called 'bad' cholesterol. Lower usually means less plaque build-up.",
  },
  {
    name: "ALT",
    unit: "U/L",
    referenceLow: 7,
    referenceHigh: 56,
    optimalLow: 7,
    optimalHigh: 30,
    plainNote: "A liver enzyme. Changes can have many causes.",
  },
  {
    name: "Vitamin D",
    unit: "ng/mL",
    referenceLow: 30,
    referenceHigh: 100,
    optimalLow: 40,
    optimalHigh: 60,
    plainNote: "A vitamin your body makes from sunlight and gets from food.",
  },
];

export function findMarker(name: string): Marker | undefined {
  return MARKERS.find((m) => m.name === name);
}

// Other names labs print for the built-in markers. Matching ignores case,
// spaces and punctuation, so "LDL-C" and "ldl c" are the same key.
const NAME_ALIASES: Record<string, string[]> = {
  HbA1c: ["hba1c", "a1c", "hemoglobin a1c", "haemoglobin a1c", "glycated hemoglobin", "glycohemoglobin"],
  "LDL cholesterol": ["ldl", "ldl cholesterol", "ldl calculated", "ldl cholesterol calc", "ldl calc", "ldl c", "ldl direct", "ldl cholesterol direct"],
  ALT: ["alt", "alt sgpt", "sgpt", "alanine aminotransferase", "alanine transaminase"],
  "Vitamin D": ["vitamin d", "vitamin d 25 hydroxy", "25 hydroxy vitamin d", "25 oh vitamin d", "vitamin d 25 oh", "vit d"],
};

function nameKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const ALIAS_INDEX = new Map<string, string>();
for (const [canonical, aliases] of Object.entries(NAME_ALIASES)) {
  ALIAS_INDEX.set(nameKey(canonical), canonical);
  for (const a of aliases) ALIAS_INDEX.set(nameKey(a), canonical);
}

// One name per marker, so results from different labs join the same trend.
// Built-in markers get their app name; anything else keeps the report's name,
// tidied up ("Cholesterol/HDL Ratio" stays as it is).
export function canonicalName(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return ALIAS_INDEX.get(nameKey(clean)) ?? clean;
}

// Every marker that has results: the built-in ones first (they carry notes and
// optimal ranges), then any other marker found in imported reports, A to Z.
// A marker that is not built in takes its unit and range from its latest result.
export function allMarkers(results: Result[]): Marker[] {
  const latestByName = new Map<string, Result>();
  for (const r of results) {
    const prev = latestByName.get(r.markerName);
    if (!prev || r.reportDate >= prev.reportDate) latestByName.set(r.markerName, r);
  }
  const builtIn = MARKERS.filter((m) => latestByName.has(m.name));
  const others = [...latestByName.keys()]
    .filter((n) => !findMarker(n))
    .sort((a, b) => a.localeCompare(b))
    .map((n) => derivedMarker(latestByName.get(n)!));
  return [...builtIn, ...others];
}

export function markerFor(name: string, results: Result[]): Marker | undefined {
  const known = findMarker(name);
  if (known) return known;
  const rows = results.filter((r) => r.markerName === name);
  if (rows.length === 0) return undefined;
  const last = rows.reduce((a, b) => (b.reportDate >= a.reportDate ? b : a));
  return derivedMarker(last);
}

function derivedMarker(last: Result): Marker {
  return {
    name: last.markerName,
    unit: last.unit,
    referenceLow: last.referenceLow,
    referenceHigh: last.referenceHigh,
    plainNote: "",
  };
}

// "100–199", "<200", ">=90" or "" when the report gave no range.
export function rangeLabel(low: number | null, high: number | null): string {
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `≤${high}`;
  if (low !== null) return `≥${low}`;
  return "";
}
