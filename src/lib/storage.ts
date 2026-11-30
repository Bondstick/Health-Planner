import sampleCsv from "../data/sample_results.csv?raw";
import type { Result } from "./types";

const KEY = "health-planner-results-v1";

// Parse the sample CSV into Result rows.
export function parseSampleCsv(csv: string): Result[] {
  const lines = csv.trim().split("\n");
  const rows = lines.slice(1); // skip header
  return rows.map((line) => {
    const [reportDate, clinicName, markerName, value, unit, low, high] = line.split(",");
    return {
      reportDate,
      clinicName,
      markerName,
      value: Number(value),
      unit,
      referenceLow: Number(low),
      referenceHigh: Number(high),
    };
  });
}

export function loadResults(): Result[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Result[]) : [];
  } catch {
    return [];
  }
}

export function saveResults(results: Result[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(results));
  } catch {
    // Storage full or blocked: the app keeps working in memory.
  }
}

export function loadSample(): Result[] {
  return parseSampleCsv(sampleCsv);
}

// True if the app has ever saved results on this device (even an empty list).
export function hasSavedResults(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return true; // storage blocked: don't auto-load, the button still works
  }
}

const NAME_KEY = "health-planner-name-v1";

export function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim());
  } catch {
    // Storage blocked: the name stays in memory for this visit.
  }
}

// Profile shown on Home. Entered by the user; stored only on this device.
export type Profile = { name: string; age: string; gender: string };

const PROFILE_KEY = "health-planner-profile-v1";

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return JSON.parse(raw) as Profile;
    // Migrate the name saved by the earlier version, if any.
    return { name: loadName(), age: "", gender: "" };
  } catch {
    return { name: "", age: "", gender: "" };
  }
}

export function saveProfile(p: Profile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch {
    // Storage blocked: the profile stays in memory for this visit.
  }
}

// Same marker, same date, same value: the same result, whichever file it came from.
export function resultKey(r: Pick<Result, "markerName" | "reportDate" | "value">): string {
  return `${r.markerName.toLowerCase()}|${r.reportDate}|${r.value}`;
}

// Adds new results to the saved ones, skipping any already there (for example
// when two PDFs overlap in dates, or the same file is imported twice).
export function mergeResults(existing: Result[], incoming: Result[]): { results: Result[]; added: number; skipped: number } {
  const seen = new Set(existing.map(resultKey));
  const out = [...existing];
  let skipped = 0;
  for (const r of incoming) {
    const k = resultKey(r);
    if (seen.has(k)) {
      skipped++;
      continue;
    }
    seen.add(k);
    out.push(r);
  }
  return { results: out, added: out.length - existing.length, skipped };
}

// True when every saved result is from the demo sample (and there is at least one).
// The first real import then replaces the sample instead of mixing with it.
export function isOnlySample(results: Result[]): boolean {
  if (results.length === 0) return false;
  const sample = new Set(loadSample().map((r) => `${resultKey(r)}|${r.clinicName}`));
  return results.every((r) => sample.has(`${resultKey(r)}|${r.clinicName}`));
}
