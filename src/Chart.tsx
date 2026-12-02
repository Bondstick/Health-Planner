import { useLayoutEffect, useRef, useState } from "react";
import { formatValue, resultStatus } from "./lib/analysis";
import { chartPosition, type HabitChange } from "./lib/lifestyle";
import { rangeLabel } from "./lib/markers";
import type { Result } from "./lib/types";
import { friendlyDate } from "./lib/dates";

// Trend chart for one marker, on a plain grid. The normal-range limits come
// from the latest report that printed a range and are drawn as dashed lines. Labs change ranges over the years, so each dot keeps the
// colour of its own report's flag, and its tooltip shows that report's range.
// The legend sits below the chart, so no label covers the data.

// Round step for gridlines: 1, 2, 2.5 or 5 times a power of ten.
export function niceStep(span: number, target = 5): number {
  const raw = span / target || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

const fmt = (v: number) => String(Math.round(v * 100) / 100);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-11-14" -> "Nov '26"
const shortDate = (d: string) => `${MON[Number(d.slice(5, 7)) - 1] ?? ""} '${d.slice(2, 4)}`;

export function Chart({
  history,
  changes,
  optLow,
  optHigh,
  unit,
}: {
  history: Result[];
  changes: HabitChange[];
  optLow: number | null;
  optHigh: number | null;
  unit: string;
}) {
  // The drawing is as wide as its card, in real pixels, so text and dots keep
  // the same size on a phone and on a wide desktop screen. 340 until measured.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(340);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setW(Math.max(280, Math.min(1400, w)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 340;
  const LEFT = 36; // room for the value labels of the gridlines
  const RIGHT = 30; // room for the limit values, outside the plot so they never cover a reading
  const TOP = 26; // room for value labels above the top dot
  const BOT = 30; // room for year labels below the plot
  const plotW = W - LEFT - RIGHT;
  const plotH = H - TOP - BOT;
  const PAD_X = 12; // keeps the first and last dot off the plot edges

  // The normal-range limits: the latest report that printed a range.
  const ranged = history.filter((h) => h.referenceLow !== null || h.referenceHigh !== null);
  const band = ranged[ranged.length - 1];
  const bandLow = band?.referenceLow ?? null;
  const bandHigh = band?.referenceHigh ?? null;

  const values = history.map((h) => h.value);
  const maxValue = Math.max(...values);
  // The scale fits every reading, the optimal band and the normal-range limits, but a
  // range limit far above the readings (such as 100 when readings are near 25)
  // would squash the line, so that limit is then left off the chart.
  const limits = [optLow, optHigh, bandLow, bandHigh !== null && bandHigh <= maxValue * 1.5 ? bandHigh : null].filter(
    (v): v is number => v !== null,
  );
  const lo0 = Math.min(...values, ...limits);
  const hi0 = Math.max(...values, ...limits);
  const step = niceStep((hi0 - lo0 || Math.abs(hi0) || 1) * 1.1);
  const yMin = lo0 >= 0 ? Math.max(0, Math.floor((lo0 - step * 0.25) / step) * step) : Math.floor((lo0 - step * 0.25) / step) * step;
  const yMax = Math.ceil((hi0 + step * 0.25) / step) * step;
  const ticks: number[] = [];
  for (let t = yMin; t <= yMax + step / 1000; t += step) ticks.push(Math.round(t * 1e6) / 1e6);

  const x = (i: number) => LEFT + PAD_X + (history.length > 1 ? (i * (plotW - 2 * PAD_X)) / (history.length - 1) : (plotW - 2 * PAD_X) / 2);
  const yRaw = (v: number) => TOP + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const y = (v: number) => Math.min(TOP + plotH, Math.max(TOP, yRaw(v)));
  const points = history.map((h, i) => `${x(i)},${yRaw(h.value)}`).join(" ");

  const rangeTexts = [...new Set(ranged.map((h) => rangeLabel(h.referenceLow, h.referenceHigh)))];
  const bandText = band ? rangeLabel(bandLow, bandHigh) : "";
  const older = rangeTexts.filter((t) => t !== bandText);
  const shown = new Set(history.map((h) => resultStatus(h)));

  return (
    <>
      <div ref={boxRef} className="chart-box">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Trend chart in ${unit}`}>
        <defs>
          <clipPath id="plot-area">
            <rect x={LEFT} y={TOP} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7fb4f5" stopOpacity="0.32" />
            <stop offset="1" stopColor="#7fb4f5" stopOpacity="0" />
          </linearGradient>
          <filter id="chart-glow" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="2.5" />
          </filter>
        </defs>
        <rect x={LEFT} y={TOP} width={plotW} height={plotH} className="plot-bg" />
        {(bandLow !== null || bandHigh !== null) && (
          <rect
            x={LEFT}
            y={y(bandHigh ?? yMax)}
            width={plotW}
            height={Math.max(0, y(bandLow ?? yMin) - y(bandHigh ?? yMax))}
            className="range-band"
          />
        )}
        {optLow !== null && optHigh !== null && (
          <rect x={LEFT} y={y(optHigh)} width={plotW} height={Math.max(0, y(optLow) - y(optHigh))} className="opt-band-fill" />
        )}
        {ticks.map((t) => (
          <g key={`g${t}`}>
            <line x1={LEFT} x2={LEFT + plotW} y1={yRaw(t)} y2={yRaw(t)} className="grid" />
            <text x={LEFT - 6} y={yRaw(t) + 3.5} textAnchor="end" className="axis">
              {fmt(t)}
            </text>
          </g>
        ))}
        {history.map((h, i) => (
          <line key={`vg${i}`} x1={x(i)} x2={x(i)} y1={TOP} y2={TOP + plotH} className="grid" />
        ))}
        {optLow !== null && optHigh !== null &&
          [optLow, optHigh].map((v) => (
            <line key={`opt${v}`} x1={LEFT} x2={LEFT + plotW} y1={yRaw(v)} y2={yRaw(v)} className="opt-line" clipPath="url(#plot-area)" />
          ))}
        {[bandLow, bandHigh].map((v, k) =>
          v !== null && v > yMin && v <= yMax ? (
            <g key={`lim${k}`}>
              <line x1={LEFT} x2={LEFT + plotW} y1={yRaw(v)} y2={yRaw(v)} className="limit-line" />
              <text x={LEFT + plotW + 4} y={yRaw(v) + 3.5} textAnchor="start" className="limit-label">
                <title>{k === 0 ? "Low limit" : "High limit"}</title>
                {fmt(v)}
              </text>
            </g>
          ) : null,
        )}
        <line x1={LEFT} x2={LEFT} y1={TOP} y2={TOP + plotH} className="frame" />
        <line x1={LEFT} x2={LEFT + plotW} y1={TOP + plotH} y2={TOP + plotH} className="frame" />
        {changes.map((c, n) => {
          const pos = chartPosition(history.map((h) => h.reportDate), c.date);
          if (pos === null) return null;
          const cx = LEFT + PAD_X + (pos * (plotW - 2 * PAD_X)) / Math.max(1, history.length - 1);
          return (
            <g key={"c" + c.date} className="habit-mark">
              <title>{c.label}</title>
              <line x1={cx} x2={cx} y1={TOP} y2={TOP + plotH} />
              <circle cx={cx} cy={TOP + 8} r={8} />
              <text x={cx} y={TOP + 11.5} textAnchor="middle">{n + 1}</text>
            </g>
          );
        })}
        {history.length > 1 && (
          <path
            d={`M${x(0)},${TOP + plotH} L${points.split(" ").join(" L")} L${x(history.length - 1)},${TOP + plotH} Z`}
            fill="url(#chart-fill)"
            clipPath="url(#plot-area)"
          />
        )}
        <polyline points={points} className="line-glow" fill="none" filter="url(#chart-glow)" clipPath="url(#plot-area)" />
        <polyline points={points} className="line" fill="none" clipPath="url(#plot-area)" />
        {history.map((h, i) => {
          const s = resultStatus(h);
          const cls = s === "In range" ? "dot ok" : s === "Near edge" ? "dot watch" : "dot out";
          const own = rangeLabel(h.referenceLow, h.referenceHigh);
          const tip = `${friendlyDate(h.reportDate)}: ${formatValue(h.value, history)} ${h.unit}${own ? `, normal range on this report ${own}` : ""}${h.flag ? ` (${h.flag})` : ""}`;
          return (
            <circle key={`${h.reportDate}|${h.clinicName}|${i}`} cx={x(i)} cy={yRaw(h.value)} r={4.5} className={cls}>
              <title>{tip}</title>
            </circle>
          );
        })}
        {/* Value labels on every dot while they fit; with many readings, only the latest. */}
        {history.map((h, i) => {
          const isLast = i === history.length - 1;
          if (isLast) {
            const s = resultStatus(h);
            const tone = s === "In range" ? "ok" : s === "Near edge" ? "watch" : "out";
            const label = formatValue(h.value, history);
            const w = label.length * 6.4 + 14;
            const py = Math.max(2, yRaw(h.value) - 27);
            return (
              <g key={`v${h.reportDate}|${i}`} className={`latest-pill ${tone}`}>
                <rect x={Math.min(x(i) - w / 2, W - w - 2)} y={py} width={w} height={17} rx={8.5} />
                <text x={Math.min(x(i), W - w / 2 - 2)} y={py + 12} textAnchor="middle">{label}</text>
              </g>
            );
          }
          return history.length <= 12 ? (
            <text key={`v${h.reportDate}|${i}`} x={x(i)} y={yRaw(h.value) - 9} textAnchor="middle" className="point-label">
              {formatValue(h.value, history)}
            </text>
          ) : null;
        })}
        {/* Date under each reading while they fit; with many readings, one year label per year. */}
        {history.map((h, i) =>
          history.length <= 8 ? (
            <text key={`x${h.reportDate}|${i}`} x={x(i)} y={H - 10} textAnchor="middle" className="axis">
              {shortDate(h.reportDate)}
            </text>
          ) : i === 0 || history[i - 1].reportDate.slice(0, 4) !== h.reportDate.slice(0, 4) ? (
            <text key={`y${h.reportDate}|${i}`} x={x(i)} y={H - 10} textAnchor="middle" className="axis">
              {h.reportDate.slice(0, 4)}
            </text>
          ) : null,
        )}
      </svg>
      </div>
      <ul className="chart-legend chips">
        {band && (
          <li><span className="swatch limit" />Normal {bandText} {unit}</li>
        )}
        {optLow !== null && optHigh !== null && (
          <li><span className="swatch optl" />Optimal {optLow}–{optHigh}</li>
        )}
        {shown.has("In range") && <li><span className="swatch dot-ok" />In range</li>}
        {shown.has("Near edge") && <li><span className="swatch dot-watch" />Near the limit</li>}
        {shown.has("Out of range") && <li><span className="swatch dots" />Out of range</li>}
      </ul>
      {(optLow !== null && optHigh !== null) || older.length > 0 || !band || (bandHigh !== null && yRaw(bandHigh) < TOP) ? (
        <p className="chart-footnote">
          {!band && "No normal range on the reports. "}
          {bandHigh !== null && yRaw(bandHigh) < TOP && `The ${fmt(bandHigh)} limit is above the chart. `}
          {older.length > 0 && `Older reports printed ${older.join(", ")}. `}
          {optLow !== null && optHigh !== null && "Optimal is a general guide, not from your lab."}
        </p>
      ) : null}
    </>
  );
}
