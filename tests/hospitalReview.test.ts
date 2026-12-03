import { describe, expect, it } from "vitest";
import { applyRange, labCounts, rangeStart, saveLabel, monthYear } from "../src/lib/hospitalReview";
import type { ImportRow } from "../src/lib/importRows";

const row = (reportDate: string, duplicate = false): ImportRow => ({
  include: !duplicate, duplicate, reportDate, markerName: "LDL", printedName: "LDL", value: "100", unit: "mg/dL",
  rangeText: "", referenceLow: null, referenceHigh: null, flag: "", flagKnown: false, source: "epic",
});
const today = new Date("2026-12-03T12:00:00Z");

describe("import review summary", () => {
  it("ticks only new results inside the range", () => {
    const rows = [row("2019-05-01"), row("2025-01-01"), row("2026-06-01", true)];
    expect(applyRange(rows, "2y", today).map((r) => r.include)).toEqual([false, true, false]);
    expect(applyRange(rows, "all", today).map((r) => r.include)).toEqual([true, true, false]);
    expect(rangeStart("1y", today)).toBe("2025-12-03");
  });
  it("counts ticked, saved and left out", () => {
    const c = labCounts(applyRange([row("2019-05-01"), row("2025-01-01"), row("2026-06-01", true)], "2y", today));
    expect(c).toMatchObject({ total: 3, ticked: 1, saved: 1, leftOut: 1, markers: 1, first: "2025-01-01" });
  });
  it("names one Save for both", () => {
    expect(saveLabel(38, 2)).toBe("Save 38 results and 2 medications");
    expect(saveLabel(0, 1)).toBe("Save 1 medication");
    expect(saveLabel(0, 0)).toBe("Nothing to save");
    expect(monthYear("2024-03-15")).toBe("Mar 2024");
  });
});
