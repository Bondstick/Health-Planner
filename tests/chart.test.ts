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

  it("puts no range label inside the plot, and names each report's range in the legend", () => {
    const html = render();
    const svg = html.slice(0, html.indexOf("</svg>"));
    expect(svg).not.toMatch(/Normal range/);
    expect(html).toContain("30–100, 30–80, 20–100");
    expect(html).toContain("a general guide, not from your lab");
  });

  it("draws one range band per reading", () => {
    expect(render().match(/class="ref-band"/g)).toHaveLength(5);
  });
});
