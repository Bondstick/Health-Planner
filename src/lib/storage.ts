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
