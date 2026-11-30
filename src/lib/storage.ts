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

export function loadSample(): Result[] {
  return parseSampleCsv(sampleCsv);
}

// True if this browser still holds results saved before accounts existed (even an empty list).
export function hasSavedResults(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return true; // storage blocked: don't auto-load, the button still works
  }
}

const NAME_KEY = "health-planner-name-v1";
const PROFILE_KEY = "health-planner-profile-v1";

// Removes everything this app kept in the browser before accounts existed,
// plus cached AI notes. Called after login (once the user chose whether to move
// old results) and on logout, so health data doesn't stay on a shared device.
export function clearLocalData(): void {
  try {
    const drop: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === KEY || k === NAME_KEY || k === PROFILE_KEY || k.startsWith("actionable:"))) drop.push(k);
    }
    drop.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Storage blocked: nothing to clear.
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

// The made-up demo sample rows: same marker, date, value and (fictional) clinic.
function sampleKeys(): Set<string> {
  return new Set(loadSample().map((r) => `${resultKey(r)}|${r.clinicName}`));
}

export function isSampleResult(r: Result, keys: Set<string> = sampleKeys()): boolean {
  return keys.has(`${resultKey(r)}|${r.clinicName}`);
}

// Drops any demo sample rows. Older versions of the app loaded the sample
// automatically, so a browser can hold sample rows mixed in with real ones.
export function withoutSample(results: Result[]): Result[] {
  const keys = sampleKeys();
  return results.filter((r) => !isSampleResult(r, keys));
}

// True when every saved result is from the demo sample (and there is at least one).
// The first real import then replaces the sample instead of mixing with it.
export function isOnlySample(results: Result[]): boolean {
  if (results.length === 0) return false;
  const sample = new Set(loadSample().map((r) => `${resultKey(r)}|${r.clinicName}`));
  return results.every((r) => sample.has(`${resultKey(r)}|${r.clinicName}`));
}
