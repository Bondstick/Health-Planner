import { resultStatus } from "./lib/analysis";
import { chartPosition, type HabitChange } from "./lib/lifestyle";
import { rangeLabel } from "./lib/markers";
import type { Result } from "./lib/types";

// Trend chart for one marker. Each reading is drawn against the normal range its
// own report printed (labs change ranges over the years), as a band that steps
// from one reading to the next. The legend sits below the chart, so no label
// covers the data.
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
  // Fixed drawing area; the SVG scales to the card's full width.
  const W = 340;
  const H = 340;
  const PX = 18; // left/right inset inside the frame
  const TOP = 26; // room for value labels above the top dot
  const BOT = 30; // room for year labels below the frame
  const plotW = W - 2 * PX;
  const plotH = H - TOP - BOT;
  const values = history.map((h) => h.value);
  const maxValue = Math.max(...values);
  // The scale fits every reading and the optimal band. A range limit far above
  // the readings (such as 100 when readings are near 25) would squash the line,
  // so the band then runs off the top instead.
  const limits = [
    optLow,
    optHigh,
    ...history.map((h) => h.referenceLow),
    ...history.map((h) => h.referenceHigh).filter((v) => v !== null && v <= maxValue * 1.5),
  ].filter((v): v is number => v !== null);
  const lo = Math.min(...values, ...limits);
  const hi = Math.max(...values, ...limits);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.1;
  const yMin = lo >= 0 ? Math.max(0, lo - pad) : lo - pad;
  const yMax = hi + pad;
  const x = (i: number) => PX + (i * plotW) / Math.max(1, history.length - 1);
  const yRaw = (v: number) => TOP + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const y = (v: number) => Math.min(TOP + plotH, Math.max(TOP, yRaw(v)));
  const points = history.map((h, i) => `${x(i)},${yRaw(h.value)}`).join(" ");
  // First index of the trailing run of readings outside their range (-1 if none).
  let outStart = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (resultStatus(history[i]) === "Out of range") outStart = i;
    else break;
  }
  // Each reading's band reaches halfway to its neighbours.
  const bandEdge = (i: number) => (i <= 0 ? PX : i >= history.length ? PX + plotW : (x(i - 1) + x(i)) / 2);
  const hasRange = history.some((h) => h.referenceLow !== null || h.referenceHigh !== null);
  const last = history[history.length - 1];
  const rangeTexts = [...new Set(history.map((h) => rangeLabel(h.referenceLow, h.referenceHigh)).filter(Boolean))];

  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Trend chart in ${unit}`}>
        <defs>
          <clipPath id="plot-area">
            <rect x={PX} y={TOP} width={plotW} height={plotH} />
          </clipPath>
        </defs>
        {outStart >= 0 && (
          <rect x={Math.max(PX, x(outStart) - 10)} y={TOP} width={PX + plotW - Math.max(PX, x(outStart) - 10)} height={plotH} className="out-zone" />
        )}
        {history.map((h, i) =>
          h.referenceLow !== null || h.referenceHigh !== null ? (
            <rect
              key={`band${i}`}
              x={bandEdge(i)}
              y={y(h.referenceHigh ?? yMax)}
              width={bandEdge(i + 1) - bandEdge(i)}
              height={Math.max(0, y(h.referenceLow ?? yMin) - y(h.referenceHigh ?? yMax))}
              className="ref-band"
            />
          ) : null,
        )}
        {optLow !== null && optHigh !== null && (
          <rect x={PX} y={y(optHigh)} width={plotW} height={Math.max(0, y(optLow) - y(optHigh))} className="opt-band" />
        )}
        {changes.map((c, n) => {
          const pos = chartPosition(history.map((h) => h.reportDate), c.date);
          if (pos === null) return null;
          const cx = PX + (pos * plotW) / Math.max(1, history.length - 1);
          return (
            <g key={"c" + c.date} className="habit-mark">
              <title>{c.label}</title>
              <line x1={cx} x2={cx} y1={TOP} y2={TOP + plotH} />
              <circle cx={cx} cy={TOP + 8} r={8} />
              <text x={cx} y={TOP + 11.5} textAnchor="middle">{n + 1}</text>
            </g>
          );
        })}
        <polyline points={points} className="line" fill="none" clipPath="url(#plot-area)" />
        {history.map((h, i) => {
          const s = resultStatus(h);
          const cls = s === "In range" ? "dot ok" : s === "Near edge" ? "dot watch" : "dot out";
          return (
            <circle key={`${h.reportDate}|${h.clinicName}|${i}`} cx={x(i)} cy={yRaw(h.value)} r={4.5} className={cls}>
              <title>{`${h.reportDate}: ${h.value} ${h.unit}`}</title>
            </circle>
          );
        })}
        {/* Value labels on every dot while they fit; with many readings, only the latest. */}
        {history.map((h, i) =>
          history.length <= 12 || i === history.length - 1 ? (
            <text key={`v${h.reportDate}|${i}`} x={x(i)} y={yRaw(h.value) - 9} textAnchor="middle" className="point-label">
              {h.value}
            </text>
          ) : null,
        )}
        {/* One year label, under the first reading of each year. */}
        {history.map((h, i) =>
          i === 0 || history[i - 1].reportDate.slice(0, 4) !== h.reportDate.slice(0, 4) ? (
            <text key={`y${h.reportDate}|${i}`} x={x(i)} y={H - 10} textAnchor="middle" className="axis">
              {h.reportDate.slice(0, 4)}
            </text>
          ) : null,
        )}
      </svg>
      <ul className="chart-legend">
        {hasRange ? (
          <li>
            <span className="swatch ref" />
            Normal range from your lab, as printed on each report
            {rangeTexts.length > 1 ? ` (it changed: ${rangeTexts.join(", ")} ${unit})` : ` (${rangeTexts[0]} ${unit})`}
            {last && rangeLabel(last.referenceLow, last.referenceHigh) && rangeTexts.length > 1 ? `. Latest: ${rangeLabel(last.referenceLow, last.referenceHigh)}.` : ""}
          </li>
        ) : (
          <li>No normal range on the reports.</li>
        )}
        {optLow !== null && optHigh !== null && (
          <li>
            <span className="swatch opt" />
            Optimal {optLow}–{optHigh} {unit}: a general guide, not from your lab. Ask your doctor what target suits you.
          </li>
        )}
      </ul>
    </>
  );
}
