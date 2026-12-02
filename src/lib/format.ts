import type { Result } from "./types";

// Show a value with the decimals the lab used for this marker: if any reading
// (or a range limit) has one decimal, 6 shows as "6.0".
export function decimalsFor(history: Result[]): number {
  let d = 0;
  const count = (n: number | null | undefined) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return;
    const t = String(n);
    const i = t.indexOf(".");
    if (i >= 0) d = Math.max(d, Math.min(2, t.length - i - 1));
  };
  for (const r of history) {
    count(r.value);
    count(r.referenceLow);
    count(r.referenceHigh);
  }
  return d;
}

export function formatValue(value: number, history: Result[]): string {
  return value.toFixed(decimalsFor(history));
}
