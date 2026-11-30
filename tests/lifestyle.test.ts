import { describe, expect, it } from "vitest";
import { EMPTY_HABITS, chartPosition, cleanHabits, habitChanges, habitCorrelations, habitLines, habitsToForm, latestSnapshot, type HabitSnapshot } from "../src/lib/lifestyle";

const snap = (date: string, extra: Partial<HabitSnapshot>): HabitSnapshot => ({ ...EMPTY_HABITS, date, ...extra });
const form = (extra: Partial<ReturnType<typeof habitsToForm>>) => ({ ...habitsToForm(EMPTY_HABITS), ...extra });

describe("cleanHabits", () => {
  it("turns form text into numbers and blanks into null", () => {
    const r = cleanHabits(form({ exerciseMinutes: " 150 ", sleepHours: "7.5", smoking: "never", diet: "  veg " }));
    expect(r).toEqual({ habits: { exerciseMinutes: 150, sleepHours: 7.5, smoking: "never", alcoholPerWeek: null, diet: "veg" } });
  });
  it("rejects numbers out of range or not numbers", () => {
    expect("error" in cleanHabits(form({ sleepHours: "30" }))).toBe(true);
    expect("error" in cleanHabits(form({ exerciseMinutes: "lots" }))).toBe(true);
    expect("error" in cleanHabits(form({ alcoholPerWeek: "-1" }))).toBe(true);
  });
  it("needs at least one habit", () => {
    expect(cleanHabits(form({}))).toEqual({ error: "Fill in at least one habit." });
  });
});

describe("habit changes", () => {
  const list = [
    snap("2025-03-10", { exerciseMinutes: 150, smoking: "never" }),
    snap("2024-01-05", { exerciseMinutes: 60, smoking: "never" }),
    snap("2025-09-01", { exerciseMinutes: 150, smoking: "never", diet: "less sugar" }),
  ];
  it("lists what changed at each snapshot after the first", () => {
    expect(habitChanges(list)).toEqual([
      { date: "2025-03-10", label: "Exercise 60 → 150 min/week, Mar 2025" },
      { date: "2025-09-01", label: "Diet: less sugar, Sep 2025" },
    ]);
  });
  it("finds the latest snapshot", () => {
    expect(latestSnapshot(list)?.date).toBe("2025-09-01");
  });
  it("writes plain lines", () => {
    expect(habitLines(list[0])).toEqual(["Exercise: 150 min a week", "Smoking: never smoked"]);
  });
});

describe("chartPosition", () => {
  const dates = ["2023-01-01", "2024-01-01", "2025-01-01"];
  it("places a date between chart points", () => {
    expect(chartPosition(dates, "2024-01-01")).toBe(1);
    expect(chartPosition(dates, "2024-07-02")).toBeCloseTo(1.5, 1);
  });
  it("is null outside the charted range", () => {
    expect(chartPosition(dates, "2022-12-31")).toBeNull();
    expect(chartPosition(dates, "2025-06-01")).toBeNull();
  });
});

describe("habitCorrelations", () => {
  const snaps = [
    snap("2024-01-05", { exerciseMinutes: 60, sleepHours: 6 }),
    snap("2025-03-10", { exerciseMinutes: 150, sleepHours: 6 }),
  ];
  const ldl = [
    { reportDate: "2023-06-01", value: 150 },
    { reportDate: "2024-11-01", value: 140 },
    { reportDate: "2025-08-01", value: 122 },
  ];
  it("compares the results just before and after a habit change", () => {
    expect(habitCorrelations(ldl, "LDL cholesterol", "mg/dL", snaps)).toEqual([
      "LDL cholesterol fell 18 mg/dL (140 → 122) from Nov 2024 to Aug 2025, after exercise went from 60 to 150 min/week in Mar 2025.",
    ]);
  });
  it("needs a result on both sides of the change", () => {
    expect(habitCorrelations(ldl.slice(0, 2), "LDL cholesterol", "mg/dL", snaps)).toEqual([]);
    expect(habitCorrelations(ldl, "LDL cholesterol", "mg/dL", snaps.slice(0, 1))).toEqual([]);
  });
  it("skips a change with no before value", () => {
    const s2 = [snap("2024-01-05", { sleepHours: 6 }), snap("2025-03-10", { sleepHours: 6, exerciseMinutes: 150 })];
    expect(habitCorrelations(ldl, "LDL cholesterol", "mg/dL", s2)).toEqual([]);
  });
});
