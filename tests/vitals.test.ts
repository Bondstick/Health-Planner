import { describe, expect, it } from "vitest";
import { emptyDay, type WearableDay } from "../src/lib/wearables";
import {
  bmiOf,
  bmiStatus,
  bpQuestions,
  bpStatus,
  cmToFtIn,
  ftInToCm,
  kgToLb,
  latestVitals,
  lbToKg,
  mergeVitals,
  readingProblem,
  vitalLines,
  vitalsSummary,
  type VitalReading,
} from "../src/lib/vitals";
import { buildCoachPrompt } from "../api/coach.js";

const reading = (over: Partial<VitalReading>): VitalReading => ({
  id: Math.random().toString(36).slice(2),
  type: "bp",
  date: "2026-11-30",
  time: "08:10",
  systolic: null,
  diastolic: null,
  pulse: null,
  weightKg: null,
  bpm: null,
  ...over,
});
const day = (date: string, over: Partial<WearableDay>): WearableDay => ({ ...emptyDay(date), ...over });

describe("units", () => {
  it("round-trips pounds and feet/inches", () => {
    expect(kgToLb(lbToKg(184))).toBe(184);
    expect(kgToLb(lbToKg(182.4))).toBe(182.4);
    expect(cmToFtIn(ftInToCm(5, 10))).toEqual({ ft: 5, inch: 10 });
  });

  it("works out BMI", () => {
    expect(bmiOf(lbToKg(182.4), ftInToCm(5, 10))).toBe(26.2);
    expect(bmiStatus(26.2).label).toBe("Above 25");
    expect(bmiStatus(22).tone).toBe("ok");
  });
});

describe("blood pressure status", () => {
  it("uses the AHA groups", () => {
    expect(bpStatus(118, 76).label).toBe("Normal");
    expect(bpStatus(128, 79).label).toBe("Elevated");
    expect(bpStatus(128, 82)).toEqual({ label: "High", tone: "watch" });
    expect(bpStatus(142, 85)).toEqual({ label: "High", tone: "out" });
    expect(bpStatus(185, 100).label).toBe("Very high");
  });
});

describe("checking a typed reading", () => {
  it("accepts a good reading and explains a bad one", () => {
    expect(readingProblem(reading({ systolic: 128, diastolic: 79 }))).toBeNull();
    expect(readingProblem(reading({ systolic: 79, diastolic: 128 }))).toMatch(/bigger/);
    expect(readingProblem(reading({ systolic: 128, diastolic: null }))).toMatch(/bottom/);
    expect(readingProblem(reading({ type: "weight", weightKg: lbToKg(10) }))).toMatch(/pounds/);
    expect(readingProblem(reading({ type: "rhr", bpm: 62 }))).toBeNull();
    expect(readingProblem(reading({ type: "rhr", bpm: 62, date: "2999-01-01" }))).toMatch(/future/);
  });
});

describe("mixing phone and typed readings", () => {
  const phone = [day("2026-11-29", { bpSystolic: 120, bpDiastolic: 78, steps: 9000 }), day("2026-11-30", { bpSystolic: 140, bpDiastolic: 90, weightKg: 83 })];
  const typed = [
    reading({ systolic: 130, diastolic: 84 }),
    reading({ systolic: 126, diastolic: 80, time: "20:00" }),
    reading({ type: "rhr", bpm: 61, date: "2026-12-01" }),
  ];

  it("uses the average of typed readings on their day and keeps the rest", () => {
    const merged = mergeVitals(phone, typed);
    expect(merged.map((d) => d.date)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(merged[1]).toMatchObject({ bpSystolic: 128, bpDiastolic: 82, weightKg: 83 });
    expect(merged[0].steps).toBe(9000);
    expect(merged[2].restingHr).toBe(61);
    expect(phone[1].bpSystolic).toBe(140); // the input is not changed
  });

  it("finds the newest of each and where it came from", () => {
    const l = latestVitals(phone, typed);
    expect(l.bp).toMatchObject({ systolic: 126, diastolic: 80, source: "you", time: "20:00" });
    expect(l.weight).toMatchObject({ kg: 83, source: "phone" });
    expect(l.rhr).toMatchObject({ bpm: 61, source: "you" });
  });
});

describe("30-day summary", () => {
  const days = [
    day("2026-10-01", { bpSystolic: 160, bpDiastolic: 100 }), // too old
    day("2026-11-05", { bpSystolic: 134, bpDiastolic: 85, weightKg: lbToKg(186) }),
    day("2026-11-20", { bpSystolic: 128, bpDiastolic: 81, restingHr: 64 }),
    day("2026-12-01", { bpSystolic: 131, bpDiastolic: 83, weightKg: lbToKg(182.4), restingHr: 62 }),
  ];
  const s = vitalsSummary(days, ftInToCm(5, 10), "2026-12-02");

  it("averages, counts high days and tracks weight", () => {
    expect(s.bp).toEqual({ systolic: 131, diastolic: 83, days: 3, highDays: 3 });
    expect(kgToLb(s.weight!.kg)).toBe(182.4);
    expect(kgToLb(-s.weight!.changeKg!)).toBe(3.6);
    expect(s.weight!.since).toBe("2026-11-05");
    expect(s.bmi).toBe(26.2);
    expect(s.rhr).toEqual({ bpm: 63, days: 2 });
  });

  it("writes plain lines for the AI and doctor questions when BP runs high", () => {
    const lines = vitalLines(s);
    expect(lines[0]).toContain("average 131/83");
    expect(lines[1]).toBe("Weight: 182.4 lb, down 3.6 lb over the last 30 days.");
    expect(lines).toContain("BMI: 26.2.");
    expect(bpQuestions(s)[0]).toContain("131/83");
    expect(bpQuestions(vitalsSummary([day("2026-12-01", { bpSystolic: 118, bpDiastolic: 76 })], null, "2026-12-02"))).toEqual([]);
  });

  it("passes vitals to the coach prompt", () => {
    const p = buildCoachPrompt(
      [{ name: "LDL", unit: "mg/dL", latest: 161, date: "2026-11-15", low: null, high: 100, status: "Out of range", trend: null }],
      [],
      vitalLines(s),
    );
    expect(p).toContain("Vitals (last 30 days):");
    expect(p).toContain("average 131/83");
    expect(buildCoachPrompt([], [])).toContain("Vitals (last 30 days):\n- None listed");
  });
});
