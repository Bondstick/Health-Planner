import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Chart } from "../src/Chart";
import type { Result } from "../src/lib/types";

// Made-up readings shaped like a real Vitamin D history: low values for years,
// ranges that change between reports, then one high reading.
const raw: [string, number, number, number, string][] = [
  ["2023-01-31", 23.4, 30, 100, "Low"],
  ["2023-12-01", 17.4, 30, 80, "Low"],
  ["2024-04-20", 26.6, 30, 100, "Low"],
  ["2025-11-05", 28.1, 30, 80, "Low"],
  ["2026-11-14", 64.3, 20, 100, ""],
];
const history: Result[] = raw.map(([reportDate, value, referenceLow, referenceHigh, flag]) => ({
  reportDate, value, referenceLow, referenceHigh, flag,
  clinicName: "Lab", markerName: "Vitamin D", unit: "ng/mL",
}));

function render(h: Result[] = history) {
  return renderToStaticMarkup(createElement(Chart, { history: h, changes: [], optLow: 40, optHigh: 60, unit: "ng/mL" }));
}

describe("trend chart", () => {
  it("keeps every dot inside the drawing area, the high last reading included", () => {
    const html = render();
    const cys = [...html.matchAll(/<circle[^>]*cy="([\d.]+)"[^>]*class="dot/g)].map((m) => Number(m[1]));
    expect(cys).toHaveLength(5);
    for (const cy of cys) {
      expect(cy).toBeGreaterThanOrEqual(26);
      expect(cy).toBeLessThanOrEqual(340 - 30);
    }
  });

  it("puts no range label inside the plot, and names the latest range and older ones in the legend", () => {
    const html = render();
    const svg = html.slice(0, html.indexOf("</svg>"));
    expect(svg).not.toMatch(/Normal range/);
    expect(html).toContain("Normal range 20–100 ng/mL, from your latest report that printed one (2026-11-14)");
    expect(html).toContain("Older reports printed 30–100, 30–80");
    expect(html).toContain("a general guide, not from your lab");
  });

  it("draws a full grid and the latest normal-range limits as dashed lines, without shaded blocks", () => {
    const html = render();
    expect(html).not.toMatch(/ref-band|out-zone/);
    expect(html.match(/class="limit-line"/g)).toHaveLength(1); // 20; 100 is above the chart
    expect(html).toContain("The 100 limit is above the chart");
    expect((html.match(/class="grid"/g) ?? []).length).toBeGreaterThan(8);
    expect(html).toContain("Nov &#x27;26");
  });

  it("colours each dot by its own report and shows that report's range in the tooltip", () => {
    const html = render();
    expect(html.match(/class="dot out"/g)).toHaveLength(4);
    expect(html).toContain("2023-12-01: 17.4 ng/mL, normal range on this report 30–80 (Low)");
  });

  it("draws one dashed limit at the high end for a range like LDL's ≤99", () => {
    const ldl: Result[] = [
      ["2022-03-01", 143, "High"], ["2023-03-01", 130, "High"], ["2026-11-01", 83, ""],
    ].map(([reportDate, value, flag]) => ({
      reportDate: reportDate as string, value: value as number, flag: flag as string,
      referenceLow: null, referenceHigh: 99, clinicName: "Lab", markerName: "LDL", unit: "mg/dL",
    }));
    const html = renderToStaticMarkup(createElement(Chart, { history: ldl, changes: [], optLow: null, optHigh: null, unit: "mg/dL" }));
    expect(html.match(/class="limit-line"/g)).toHaveLength(1);
    expect(html).toMatch(/High limit<\/title>99/);
    expect(html).toContain("Normal range ≤99 mg/dL");
  });
});
