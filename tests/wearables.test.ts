import { describe, expect, it } from "vitest";
import { asleepMinutes, average, emptyDay, latestDay, seriesFor, sleepByDay, summarizeDays, syncStart, wearableLines } from "../src/lib/wearables";

// ISO time for a local date and hour, so tests pass in any time zone.
const at = (date: string, hour = 0, min = 0) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, hour, min).toISOString();
};

describe("sleep", () => {
  it("counts only asleep stages when stages exist", () => {
    expect(
      asleepMinutes({
        startDate: at("2026-11-30", 23),
        endDate: at("2026-12-01", 7),
        value: 480,
        stages: [
          { stage: "light", durationMinutes: 200 },
          { stage: "deep", durationMinutes: 90 },
          { stage: "rem", durationMinutes: 100 },
          { stage: "awake", durationMinutes: 30 },
        ],
      }),
    ).toBe(390);
  });
  it("puts a night on the day you woke up and doesn't double count two apps", () => {
    const m = sleepByDay([
      { startDate: at("2026-11-30", 23), endDate: at("2026-12-01", 7), value: 480, sourceId: "watch" },
      { startDate: at("2026-11-30", 23, 30), endDate: at("2026-12-01", 6, 30), value: 420, sourceId: "phone" },
      { startDate: at("2026-12-01", 14), endDate: at("2026-12-01", 14, 30), value: 30, sourceId: "watch" },
    ]);
    expect(m.get("2026-12-01")).toBe(510); // watch: night + nap; phone's shorter total ignored
  });
});

describe("Apple Health sleep", () => {
  // iPhone returns one sample per stage, plus "in bed" from the phone itself.
  const seg = (start: number, end: number, stage: string, sourceId: string) => {
    const startDate = at("2026-12-01", start);
    const endDate = at("2026-12-01", end);
    const durationMinutes = (end - start) * 60;
    return { startDate, endDate, value: durationMinutes, sourceId, stages: [{ stage, durationMinutes }] };
  };
  it("adds up the asleep stages and ignores in bed and awake", () => {
    const nights = sleepByDay([
      seg(0, 3, "light", "watch"),
      seg(3, 4, "awake", "watch"),
      seg(4, 5, "deep", "watch"),
      seg(5, 7, "rem", "watch"),
      seg(0, 8, "inBed", "phone"),
    ]);
    expect(nights.get("2026-12-01")).toBe(360);
  });
});

describe("summarizeDays", () => {
  it("builds one summary per day", () => {
    const days = summarizeDays({
      steps: [{ startDate: at("2026-11-30"), value: 8412.4 }, { startDate: at("2026-12-01"), value: 0 }],
      restingHr: [
        { startDate: at("2026-11-30", 6), endDate: at("2026-11-30", 6), value: 58 },
        { startDate: at("2026-11-30", 7), endDate: at("2026-11-30", 7), value: 59.2 },
      ],
      weight: [{ startDate: at("2026-12-01", 7), endDate: at("2026-12-01", 7), value: 72.345 }],
      hrv: [
        { startDate: at("2026-11-30", 3), endDate: at("2026-11-30", 3), value: 40 },
        { startDate: at("2026-11-30", 4), endDate: at("2026-11-30", 4), value: 50 },
      ],
      bloodPressure: [
        { startDate: at("2026-12-01", 8), endDate: at("2026-12-01", 8), value: 0, systolic: 120, diastolic: 80 },
        { startDate: at("2026-12-01", 20), endDate: at("2026-12-01", 20), value: 0, systolic: 130, diastolic: 84 },
      ],
      glucose: [{ startDate: at("2026-12-01", 9), endDate: at("2026-12-01", 9), value: 98 }],
    });
    expect(days).toEqual([
      { ...emptyDay("2026-11-30"), steps: 8412, restingHr: 59, hrvMs: 45 },
      { ...emptyDay("2026-12-01"), weightKg: 72.3, bpSystolic: 125, bpDiastolic: 82, glucoseMgDl: 98 },
    ]);
  });
  it("drops impossible readings", () => {
    const days = summarizeDays({ restingHr: [{ startDate: at("2026-12-01"), endDate: at("2026-12-01"), value: 900 }] });
    expect(days).toEqual([]);
  });
});

describe("display", () => {
  it("shows the latest day with data", () => {
    const d = latestDay([
      { ...emptyDay("2026-11-29"), steps: 100 },
      { ...emptyDay("2026-12-01") },
      { ...emptyDay("2026-11-30"), sleepMinutes: 425, bpSystolic: 120, bpDiastolic: 80 },
    ]);
    expect(d?.date).toBe("2026-11-30");
    expect(wearableLines(d!)).toEqual(["Sleep: 7 h 5 min", "Blood pressure: 120/80"]);
  });
});

describe("syncStart", () => {
  const now = new Date(2026, 11, 1, 10);
  const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
  it("goes back two years on the first sync when history is allowed, else 30 days", () => {
    expect(day(syncStart(now, null, true))).toBe("2024-12-1");
    expect(day(syncStart(now, null, false))).toBe("2026-11-1");
  });
  it("refreshes the last week, or back to just before a long gap", () => {
    expect(day(syncStart(now, "2026-11-30", true))).toBe("2026-11-24");
    expect(day(syncStart(now, "2026-11-10", true))).toBe("2026-11-8");
    expect(day(syncStart(now, "2025-01-01", false))).toBe("2026-11-1");
  });
});

describe("trends", () => {
  it("picks the days with an item, limited to the last N days", () => {
    const days = [
      { ...emptyDay("2026-10-01"), steps: 100 },
      { ...emptyDay("2026-11-30"), steps: 300, weightKg: 70 },
      { ...emptyDay("2026-11-15"), steps: 200 },
      { ...emptyDay("2026-11-20") },
    ];
    expect(seriesFor(days, "steps", 30, "2026-12-01").map((p) => p.value)).toEqual([200, 300]);
    expect(seriesFor(days, "steps").length).toBe(3);
    expect(average(seriesFor(days, "steps", 30, "2026-12-01"))).toBe(250);
    expect(average([])).toBeNull();
  });
});
