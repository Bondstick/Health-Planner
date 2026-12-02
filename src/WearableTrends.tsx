import { useState } from "react";
import { niceStep } from "./Chart";
import { WEARABLE_METRICS, average, latestDay, seriesFor, type SeriesPoint, type WearableDay, type WearableMetric } from "./lib/wearables";
import { bmiOf, kgToLb } from "./lib/vitals";
import { friendlyDate } from "./lib/dates";

// A tile: one wearable item, with an optional change of units (weight in lb) or a
// value worked out from another (BMI from weight and height).
type Tile = WearableMetric & { id: string; scale?: (v: number) => number };

function tilesFor(heightCm: number | null): Tile[] {
  const out: Tile[] = [];
  for (const m of WEARABLE_METRICS) {
    if (m.field === "weightKg") {
      out.push({ ...m, id: "weight", unit: "lb", scale: kgToLb, show: (d) => kgToLb(d.weightKg!).toFixed(1) });
      if (heightCm)
        out.push({ ...m, id: "bmi", label: "BMI", unit: "", scale: (v) => bmiOf(v, heightCm), show: (d) => String(bmiOf(d.weightKg!, heightCm)) });
    } else out.push({ ...m, id: m.field });
  }
  return out;
}

const scaled = (points: SeriesPoint[], t: Tile) => (t.scale ? points.map((p) => ({ ...p, value: t.scale!(p.value) })) : points);

// Home's Wearables & vitals section: one tile per item with a 30-day sparkline.
// Phone data and readings typed in My Data are combined. Tapping a tile opens the
// full chart for every day saved. Read-only.
export function WearableTrends({ days, heightCm = null, hasTyped = false }: { days: WearableDay[]; heightCm?: number | null; hasTyped?: boolean }) {
  const [open, setOpen] = useState<Tile | null>(null);
  const metrics = tilesFor(heightCm).filter((m) => seriesFor(days, m.field).length > 0);
  if (!metrics.length) return null;

  if (open) {
    const all = scaled(seriesFor(days, open.field), open);
    return (
      <div className="card wearable-detail">
        <button className="link" onClick={() => setOpen(null)}>← Back</button>
        <h2>{open.label}</h2>
        <p className="muted small">
          {all.length} {all.length === 1 ? "day" : "days"} from {friendlyDate(all[0].date)} to {friendlyDate(all[all.length - 1].date)}
          {open.field === "sleepMinutes" ? ", in hours" : open.unit ? `, in ${open.unit}` : ""}
          {open.field === "bpSystolic" ? ". The line shows the top number." : "."}
        </p>
        <WearableChart points={all} unit={open.unit} isSleep={open.field === "sleepMinutes"} />
      </div>
    );
  }

  const latest = latestDay(days);
  return (
    <>
      <h2 className="section-title">Wearables &amp; vitals</h2>
      <div className="metric-grid">
        {metrics.map((m) => {
          const recent = scaled(seriesFor(days, m.field, 30), m);
          const lastDay = [...days].filter((d) => d[m.field] !== null).sort((a, b) => a.date.localeCompare(b.date)).pop()!;
          const avg = average(recent);
          return (
            <button key={m.id} className="metric-card wearable-tile" onClick={() => setOpen(m)}>
              <span className="metric-text">
                <span className="metric-name">{m.label}</span>
                <span className="metric-value">
                  {m.show(lastDay)} {m.unit && m.field !== "sleepMinutes" && <small>{m.unit}</small>}
                </span>
                <span className="metric-trend">
                  {avg !== null && recent.length > 1
                    ? `30-day avg ${fmtAvg(m, avg)}${m.field === "bpSystolic" ? bottomAvg(days) : ""}`
                    : friendlyDate(lastDay.date)}
                </span>
                {recent.length > 1 && <Sparkline points={recent} />}
              </span>
            </button>
          );
        })}
      </div>
      {latest && <p className="muted small">{hasTyped ? "From your phone and readings you added" : "From your phone"}, last day {friendlyDate(latest.date)}.</p>}
    </>
  );
}

// "/81": the 30-day average of the bottom number, shown after the top one.
function bottomAvg(days: WearableDay[]): string {
  const v = average(seriesFor(days, "bpDiastolic", 30));
  return v === null ? "" : `/${Math.round(v)}`;
}

function fmtAvg(m: Tile, v: number): string {
  if (m.field === "sleepMinutes") return `${Math.floor(v / 60)}h ${Math.round(v % 60)}m`;
  if (m.field === "weightKg") return (Math.round(v * 10) / 10).toFixed(1);
  return Math.round(v).toLocaleString("en-US");
}

function Sparkline({ points }: { points: SeriesPoint[] }) {
  const W = 120;
  const H = 28;
  const vals = points.map((p) => p.value);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const t0 = Date.parse(points[0].date);
  const span = Date.parse(points[points.length - 1].date) - t0 || 1;
  const x = (p: SeriesPoint) => 2 + ((Date.parse(p.date) - t0) / span) * (W - 4);
  const y = (v: number) => (hi === lo ? H / 2 : 2 + (1 - (v - lo) / (hi - lo)) * (H - 4));
  return (
    <svg className="sparkline" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points.map((p) => `${x(p)},${y(p.value)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

// Full chart: every saved day on a time axis, gridlines with round numbers.
export function WearableChart({ points, unit, isSleep }: { points: SeriesPoint[]; unit: string; isSleep: boolean }) {
  const W = 340;
  const H = 220;
  const LEFT = 44;
  const RIGHT = 10;
  const TOP = 12;
  const BOT = 26;
  const plotW = W - LEFT - RIGHT;
  const plotH = H - TOP - BOT;
  // Sleep is charted in hours, which read better than minutes.
  const vals = points.map((p) => (isSleep ? p.value / 60 : p.value));
  const lo0 = Math.min(...vals);
  const hi0 = Math.max(...vals);
  const step = niceStep((hi0 - lo0 || Math.abs(hi0) || 1) * 1.1, 4);
  const yMin = Math.max(0, Math.floor((lo0 - step * 0.25) / step) * step);
  const yMax = Math.ceil((hi0 + step * 0.25) / step) * step;
  const ticks: number[] = [];
  for (let t = yMin; t <= yMax + step / 1000; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  const t0 = Date.parse(points[0].date);
  const span = Date.parse(points[points.length - 1].date) - t0;
  const x = (d: string) => LEFT + (span ? ((Date.parse(d) - t0) / span) * plotW : plotW / 2);
  const y = (v: number) => TOP + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH;
  const xLabels = points.length > 1 ? [points[0], points[Math.floor(points.length / 2)], points[points.length - 1]] : [points[0]];

  return (
    <svg className="wearable-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Chart of ${points.length} days`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(t)} y2={y(t)} stroke="#e4e8ec" />
          <text x={LEFT - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7785">
            {t.toLocaleString("en-US")}
          </text>
        </g>
      ))}
      <polyline
        points={points.map((p, i) => `${x(p.date)},${y(vals[i])}`).join(" ")}
        fill="none"
        stroke="#2f80ed"
        strokeWidth="2"
      />
      {points.length <= 60 &&
        points.map((p, i) => (
          <circle key={p.date} cx={x(p.date)} cy={y(vals[i])} r="3" fill="#2f80ed">
            <title>{`${friendlyDate(p.date)}: ${isSleep ? `${Math.floor(p.value / 60)}h ${p.value % 60}m` : `${p.value} ${unit}`}`}</title>
          </circle>
        ))}
      {xLabels.map((p, i) => (
        <text
          key={p.date + i}
          x={x(p.date)}
          y={H - 8}
          fontSize="11"
          fill="#6b7785"
          textAnchor={xLabels.length === 1 ? "middle" : i === 0 ? "start" : i === xLabels.length - 1 ? "end" : "middle"}
        >
          {label(p.date)}
        </text>
      ))}
    </svg>
  );
}
