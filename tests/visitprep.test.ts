import { describe, expect, it } from "vitest";
import { doctorQuestions, visitPrepItems, visitReason } from "../src/lib/analysis";
import { bpVisit, vitalsSummary } from "../src/lib/vitals";
import type { Result } from "../src/lib/types";
import type { WearableDay } from "../src/lib/wearables";
import { emptyDay } from "../src/lib/wearables";

const r = (markerName: string, reportDate: string, value: number, low: number | null, high: number | null, flag = ""): Result => ({
  markerName, reportDate, value, unit: "x", clinicName: "Clinic", referenceLow: low, referenceHigh: high, flag,
});
const m = (name: string) => ({ name, unit: "x", referenceLow: null, referenceHigh: null, plainNote: "" });

describe("why a marker is on Doctor visit prep", () => {
  it("says above range and since when it has been rising", () => {
    const h = [r("HbA1c", "2021-03-01", 5.5, 4, 5.6), r("HbA1c", "2023-03-01", 5.7, 4, 5.6, "High"), r("HbA1c", "2026-10-15", 6, 4, 5.6, "High")];
    expect(visitReason(h)).toEqual({ label: "Above range", detail: "rising since 2021", tone: "out" });
  });

  it("calls a small miss 'just below range' and notes the first time", () => {
    const h = [r("Albumin", "2024-01-01", 4.0, 3.5, 5), r("Albumin", "2026-10-15", 3.4, 3.5, 5, "Low")];
    expect(visitReason(h)).toEqual({ label: "Just below range", detail: "first time low", tone: "watch" });
  });

  it("calls a marker improving when it moves back toward the middle", () => {
    const h = [r("LDL cholesterol", "2021-01-01", 162, 0, 99, "High"), r("LDL cholesterol", "2026-10-15", 104, 0, 99, "High")];
    expect(visitReason(h).detail).toBe("down from 162 in 2021");
    expect(doctorQuestions(h, m("LDL cholesterol"))[1]).toContain("What's likely helping");
  });

  it("asks a marker-specific question with the person's numbers", () => {
    const h = [r("ALT", "2021-01-01", 30, 7, 40), r("ALT", "2026-10-15", 47, 7, 40, "High")];
    const q = doctorQuestions(h, m("ALT"));
    expect(q[0]).toBe("My ALT went from 30 to 47 since 2021. Could any of my medications, supplements or alcohol be playing a part?");
    expect(new Set(q).size).toBe(3);
  });

  it("falls back to a plain question for other markers", () => {
    const h = [r("Chloride", "2026-10-15", 108, 98, 107, "High")];
    expect(doctorQuestions(h, m("Chloride"))[0]).toContain("Could my medications or hydration");
    const odd = [r("Lipase", "2026-10-15", 70, 10, 60, "High")];
    expect(doctorQuestions(odd, m("Lipase"))[0]).toBe("My lipase is 70, above the normal range. What could cause a high lipase, and does it need follow-up?");
  });

  it("gives each Visit prep item its latest result and reason", () => {
    const items = visitPrepItems([r("Glucose", "2026-10-15", 106, 70, 99, "High")]);
    expect(items[0].latest.value).toBe(106);
    expect(items[0].reason.label).toBe("Above range");
  });
});

describe("blood pressure on Doctor visit prep", () => {
  const day = (date: string, s: number, d: number): WearableDay => ({ ...emptyDay(date), bpSystolic: s, bpDiastolic: d });
  const bp = (s: number, d: number) => bpVisit(vitalsSummary([day("2026-12-01", s, d)], null, "2026-12-02"));

  it("shows no card when blood pressure is normal", () => {
    expect(bp(118, 76)).toBeNull();
  });
  it("explains a bottom number right at 80 instead of calling it high", () => {
    const v = bp(120, 80)!;
    expect(v.label).toBe("Bottom number at 80");
    expect(v.questions[0]).not.toContain("high enough");
  });
  it("names the elevated, stage 1 and high ranges", () => {
    expect(bp(124, 76)!.label).toBe("Elevated");
    expect(bp(134, 84)!.label).toBe("Stage 1 range");
    expect(bp(146, 92)!.label).toBe("High");
  });
});
