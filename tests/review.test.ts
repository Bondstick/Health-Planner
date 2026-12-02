import { describe, expect, it } from "vitest";
import { formatValue, inSentence, radarFlags, visitPrepItems, doctorQuestions } from "../src/lib/analysis";
import { findMarker } from "../src/lib/markers";
import { friendlyDate } from "../src/lib/dates";
import type { Result } from "../src/lib/types";

const r = (markerName: string, reportDate: string, value: number, low: number | null, high: number | null, flag = ""): Result => ({
  markerName, reportDate, value, unit: "x", clinicName: "Clinic", referenceLow: low, referenceHigh: high, flag,
});

describe("watch list and visit prep", () => {
  // LDL falling from 162 back into range: good news, not a warning.
  const ldl = [r("LDL cholesterol", "2022-03-14", 162, 0, 99, "High"), r("LDL cholesterol", "2024-05-20", 121, 0, 99, "High"), r("LDL cholesterol", "2025-06-09", 104, 0, 99, "High"), r("LDL cholesterol", "2026-10-15", 94, 0, 99)];
  const a1c = [r("HbA1c", "2023-04-03", 5.5, 4, 5.6), r("HbA1c", "2024-05-20", 5.7, 4, 5.6, "High"), r("HbA1c", "2026-10-15", 6, 4, 5.6, "High")];
  const vitD = [r("Vitamin D", "2022-03-14", 40, 30, 100), r("Vitamin D", "2024-05-20", 36, 30, 100), r("Vitamin D", "2026-10-15", 32, 30, 100)];
  const all = [...ldl, ...a1c, ...vitD];

  it("leaves out a marker that is improving", () => {
    const names = radarFlags(all).map((f) => f.markerName);
    expect(names).not.toContain("LDL cholesterol");
    expect(names).toContain("HbA1c");
    expect(names).toContain("Vitamin D"); // falling toward its low limit
  });

  it("doesn't list an improving, in-range marker in Visit prep", () => {
    const names = visitPrepItems(all).map((i) => i.marker.name);
    expect(names).not.toContain("LDL cholesterol");
    expect(names).toContain("HbA1c");
  });
});

describe("wording", () => {
  it("keeps the lab's decimals", () => {
    const h = [r("HbA1c", "2025-01-01", 5.9, 4, 5.6), r("HbA1c", "2026-01-01", 6, 4, 5.6)];
    expect(formatValue(6, h)).toBe("6.0");
    expect(formatValue(94, [r("LDL", "2026-01-01", 94, 0, 99)])).toBe("94");
  });

  it("lowercases plain marker names in sentences only", () => {
    expect(inSentence("Glucose")).toBe("glucose");
    expect(inSentence("Vitamin D")).toBe("vitamin D");
    expect(inSentence("HbA1c")).toBe("HbA1c");
    expect(inSentence("LDL cholesterol")).toBe("LDL cholesterol");
    const g = [r("Glucose", "2025-01-01", 101, 65, 99, "High"), r("Glucose", "2026-01-01", 106, 65, 99, "High")];
    const m = findMarker("Glucose") ?? { name: "Glucose", unit: "mg/dL", referenceLow: 65, referenceHigh: 99, plainNote: "" };
    expect(doctorQuestions(g, m)[0]).toContain("My glucose went from 101 to 106");
  });

  it("shows friendly dates", () => {
    const today = new Date(2026, 11, 2);
    expect(friendlyDate("2026-12-02", today)).toBe("Dec 2");
    expect(friendlyDate("2022-03-14", today)).toBe("Mar 14, 2022");
    expect(friendlyDate("not a date", today)).toBe("not a date");
  });
});

import { trendQuality } from "../src/lib/analysis";
describe("good or bad trend", () => {
  const r2 = (v: number, low: number | null, high: number | null) => ({ markerName: "X", reportDate: `202${v % 9}-01-01`, value: v, unit: "x", clinicName: "C", referenceLow: low, referenceHigh: high, flag: "" });
  it("calls a fall toward the middle improving and a rise past the top worsening", () => {
    expect(trendQuality([{ ...r2(162, 0, 99), reportDate: "2022-01-01" }, { ...r2(94, 0, 99), reportDate: "2026-01-01" }])).toBe("improving");
    expect(trendQuality([{ ...r2(24, 0, 44), reportDate: "2022-01-01" }, { ...r2(47, 0, 44), reportDate: "2026-01-01" }])).toBe("worsening");
    expect(trendQuality([{ ...r2(18, 30, 100), reportDate: "2022-01-01" }, { ...r2(42, 30, 100), reportDate: "2026-01-01" }])).toBe("improving");
    expect(trendQuality([{ ...r2(41, 39, null), reportDate: "2022-01-01" }, { ...r2(52, 39, null), reportDate: "2026-01-01" }])).toBe("improving");
    expect(trendQuality([{ ...r2(5, null, null), reportDate: "2022-01-01" }, { ...r2(6, null, null), reportDate: "2026-01-01" }])).toBe("unknown");
  });
});
