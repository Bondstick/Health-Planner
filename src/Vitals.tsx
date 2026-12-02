import { useEffect, useRef, useState } from "react";
import { newMedicationId } from "./lib/medications";
import { todayIso } from "./lib/lifestyle";
import type { WearableDay } from "./lib/wearables";
import {
  bmiOf,
  bmiStatus,
  bpNote,
  bpStatus,
  cmToFtIn,
  ftInToCm,
  heightLabel,
  kgToLb,
  latestVitals,
  lbToKg,
  readingProblem,
  rhrStatus,
  weightChangeLabel,
  type Status,
  type VitalReading,
  type VitalType,
  type VitalsSummary,
} from "./lib/vitals";

export type VitalsState = {
  readings: VitalReading[];
  heightCm: number | null;
  status: "loading" | "ready" | "error";
  onSave: (r: VitalReading) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
  onSaveHeight: (cm: number) => Promise<boolean>;
  onRetry: () => void;
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function whenLabel(date: string, time: string): string {
  const today = todayIso();
  const [y, m, d] = today.split("-").map(Number);
  const yesterday = todayIso(new Date(y, m - 1, d - 1));
  const day = date === today ? "Today" : date === yesterday ? "Yesterday" : `${MON[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
  if (!time) return day;
  const [hh, mm] = time.split(":").map(Number);
  return `${day}, ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
}

function nowTime(): string {
  const n = new Date();
  return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`;
}

function readingText(r: VitalReading): string {
  if (r.type === "bp") return `BP ${r.systolic}/${r.diastolic}`;
  if (r.type === "weight") return `Weight ${kgToLb(r.weightKg!).toFixed(1)} lb`;
  return `Resting HR ${r.bpm} bpm`;
}

function StatusChip({ s }: { s: Status }) {
  return <span className={`vital-status ${s.tone}`}>{s.label}</span>;
}

function Icon({ kind }: { kind: "bp" | "wt" | "bmi" | "hr" }) {
  const paths: Record<string, JSX.Element> = {
    bp: (
      <>
        <path d="M12 21s-7-4.4-9.3-9A5.2 5.2 0 0 1 12 6.6 5.2 5.2 0 0 1 21.3 12c-2.3 4.6-9.3 9-9.3 9z" />
        <path d="M6 12h3l1.5-2.5 2 5 1.5-2.5h4" />
      </>
    ),
    wt: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="4" />
        <path d="M8.5 10a4.5 4.5 0 0 1 7 0M12 10l1.2-1.8" />
      </>
    ),
    bmi: (
      <>
        <circle cx="12" cy="5" r="2.2" />
        <path d="M12 8v7M8 10.5h8M9.5 21l2.5-6 2.5 6" />
      </>
    ),
    hr: <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />,
  };
  return (
    <span className={`vital-icon ${kind}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {paths[kind]}
      </svg>
    </span>
  );
}

function Source({ source }: { source: "you" | "phone" }) {
  return source === "you" ? <span className="vital-src you">✎ You</span> : <span className="vital-src">⌚ Phone</span>;
}

// My Data: the latest of each vital, height, adding and removing typed readings.
export function VitalsCard({ state, days, weightChangeKg }: { state: VitalsState; days: WearableDay[]; weightChangeKg: number | null }) {
  const { readings, heightCm, status, onRemove, onRetry } = state;
  const [adding, setAdding] = useState(false);
  const [editingHeight, setEditingHeight] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = latestVitals(days, readings);
  const bmi = latest.weight && heightCm ? bmiOf(latest.weight.kg, heightCm) : null;
  const mine = [...readings].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? mine : mine.slice(0, 5);

  async function remove(id: string) {
    setRemoving(id);
    setError(null);
    if (!(await onRemove(id))) setError("Couldn't remove that reading. Check your connection and try again.");
    setRemoving(null);
  }

  return (
    <div className="card vitals-card">
      <div className="vitals-head">
        <h2>Vitals</h2>
        {status === "ready" && !editingHeight && (
          <button className="height-chip" onClick={() => setEditingHeight(true)}>
            {heightCm ? <>Height {heightLabel(heightCm)} <b>Edit</b></> : <b>Add your height</b>}
          </button>
        )}
      </div>
      {status === "loading" && <p className="muted">Loading your vitals…</p>}
      {status === "error" && (
        <>
          <p className="muted">Couldn't load your vitals.</p>
          <button className="btn secondary" onClick={onRetry}>Try again</button>
        </>
      )}
      {status === "ready" && (
        <>
          {editingHeight && <HeightForm initial={heightCm} onSave={state.onSaveHeight} onDone={() => setEditingHeight(false)} />}
          <div className="vital-rows">
            <div className="vital-row">
              <Icon kind="bp" />
              <span className="vital-text"><b>Blood pressure</b><small>{latest.bp ? <><Source source={latest.bp.source} /> {whenLabel(latest.bp.date, latest.bp.time)}</> : "No readings yet"}</small></span>
              {latest.bp && (
                <span className="vital-value"><b>{latest.bp.systolic}/{latest.bp.diastolic} <small>mmHg</small></b><StatusChip s={bpStatus(latest.bp.systolic, latest.bp.diastolic)} /></span>
              )}
            </div>
            <div className="vital-row">
              <Icon kind="wt" />
              <span className="vital-text"><b>Weight</b><small>{latest.weight ? <><Source source={latest.weight.source} /> {whenLabel(latest.weight.date, latest.weight.time)}</> : "No readings yet"}</small></span>
              {latest.weight && (
                <span className="vital-value">
                  <b>{kgToLb(latest.weight.kg).toFixed(1)} <small>lb</small></b>
                  {weightChangeKg !== null && <span className="vital-status neutral">{weightChangeLabel(weightChangeKg)} · 30 days</span>}
                </span>
              )}
            </div>
            <div className="vital-row">
              <Icon kind="bmi" />
              <span className="vital-text"><b>BMI</b><small>{!heightCm ? "Needs your height" : !latest.weight ? "Needs a weight reading" : "From weight and height"}</small></span>
              {bmi !== null && <span className="vital-value"><b>{bmi}</b><StatusChip s={bmiStatus(bmi)} /></span>}
              {!heightCm && !editingHeight && <button className="btn secondary add-height" onClick={() => setEditingHeight(true)}>Add height</button>}
            </div>
            <div className="vital-row">
              <Icon kind="hr" />
              <span className="vital-text"><b>Resting heart rate</b><small>{latest.rhr ? <><Source source={latest.rhr.source} /> {whenLabel(latest.rhr.date, latest.rhr.time)}</> : "No readings yet"}</small></span>
              {latest.rhr && <span className="vital-value"><b>{latest.rhr.bpm} <small>bpm</small></b><StatusChip s={rhrStatus(latest.rhr.bpm)} /></span>}
            </div>
          </div>
          <button className="btn full" onClick={() => setAdding(true)}>+ Add a reading</button>
          {mine.length > 0 && (
            <>
              <p className="vitals-sect">Readings you added</p>
              {shown.map((r) => (
                <div className="vital-entry" key={r.id}>
                  <span><i>{whenLabel(r.date, r.time)}</i>{readingText(r)}</span>
                  <button className="link danger-link" disabled={removing !== null} onClick={() => remove(r.id)} aria-label={`Remove ${readingText(r)} from ${whenLabel(r.date, r.time)}`}>
                    {removing === r.id ? "Removing…" : "Remove"}
                  </button>
                </div>
              ))}
              {mine.length > 5 && (
                <button className="link more-link" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show less" : `Show all (${mine.length})`}</button>
              )}
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="muted small vitals-note">Phone readings are changed in Apple Health or Health Connect.</p>
        </>
      )}
      {adding && <AddReadingSheet onSave={state.onSave} onClose={() => setAdding(false)} />}
    </div>
  );
}

function HeightForm({ initial, onSave, onDone }: { initial: number | null; onSave: (cm: number) => Promise<boolean>; onDone: () => void }) {
  const start = initial ? cmToFtIn(initial) : null;
  const [ft, setFt] = useState(start ? String(start.ft) : "");
  const [inch, setInch] = useState(start ? String(start.inch) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const f = Number(ft);
    const i = inch.trim() === "" ? 0 : Number(inch);
    if (!Number.isInteger(f) || f < 2 || f > 8 || !Number.isFinite(i) || i < 0 || i >= 12) {
      setError("Enter feet (2 to 8) and inches (0 to 11).");
      return;
    }
    setBusy(true);
    setError(null);
    if (await onSave(ftInToCm(f, i))) onDone();
    else setError("Couldn't save your height. Check your connection and try again.");
    setBusy(false);
  }

  return (
    <form className="height-form" onSubmit={save}>
      <div className="row">
        <label>Feet<input inputMode="numeric" value={ft} onChange={(e) => setFt(e.target.value)} placeholder="5" autoFocus /></label>
        <label>Inches<input inputMode="decimal" value={inch} onChange={(e) => setInch(e.target.value)} placeholder="10" /></label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Save height"}</button>
        <button className="btn secondary" type="button" disabled={busy} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

const TYPES: { id: VitalType; label: string }[] = [
  { id: "bp", label: "Blood pressure" },
  { id: "weight", label: "Weight" },
  { id: "rhr", label: "Resting HR" },
];

const toNum = (v: string) => (v.trim() === "" ? null : Number(v));

function AddReadingSheet({ onSave, onClose }: { onSave: (r: VitalReading) => Promise<boolean>; onClose: () => void }) {
  const [type, setType] = useState<VitalType>("bp");
  const [sys, setSys] = useState("");
  const [dia, setDia] = useState("");
  const [pulse, setPulse] = useState("");
  const [lb, setLb] = useState("");
  const [bpm, setBpm] = useState("");
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState(nowTime());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const s = toNum(sys);
  const d = toNum(dia);
  const showNote = type === "bp" && s !== null && d !== null && s >= 60 && s <= 260 && d >= 30 && d <= 160 && s > d;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const w = toNum(lb);
    const r: VitalReading = {
      id: newMedicationId(),
      type,
      date,
      time,
      systolic: type === "bp" ? s : null,
      diastolic: type === "bp" ? d : null,
      pulse: type === "bp" ? toNum(pulse) : null,
      weightKg: type === "weight" && w !== null && Number.isFinite(w) ? lbToKg(w) : null,
      bpm: type === "rhr" ? toNum(bpm) : null,
    };
    const problem = readingProblem(r);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    if (await onSave(r)) onClose();
    else {
      setError("Couldn't save the reading. Check your connection and try again.");
      setBusy(false);
    }
  }

  const st = showNote ? bpStatus(s!, d!) : null;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <form className="sheet vitals-sheet" role="dialog" aria-modal="true" aria-labelledby="add-reading-title" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="coach-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="add-reading-title">Add a reading</h2>
          <button ref={closeRef} type="button" className="coach-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="seg" role="tablist">
          {TYPES.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={type === t.id} className={type === t.id ? "on" : ""} onClick={() => { setType(t.id); setError(null); }}>
              {t.label}
            </button>
          ))}
        </div>

        {type === "bp" && (
          <>
            <div className="bp-inputs">
              <label>Top number<input className="big-num" inputMode="numeric" value={sys} onChange={(e) => setSys(e.target.value)} placeholder="120" autoFocus /><small>Systolic</small></label>
              <span className="bp-slash" aria-hidden="true">/</span>
              <label>Bottom number<input className="big-num" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value)} placeholder="80" /><small>Diastolic</small></label>
            </div>
            <label>Pulse <span className="muted">(optional, bpm)</span><input inputMode="numeric" value={pulse} onChange={(e) => setPulse(e.target.value)} placeholder="e.g. 66" /></label>
          </>
        )}
        {type === "weight" && (
          <label>Weight <span className="muted">(lb)</span><input className="big-num" inputMode="decimal" value={lb} onChange={(e) => setLb(e.target.value)} placeholder="e.g. 182.4" autoFocus /></label>
        )}
        {type === "rhr" && (
          <label>Resting heart rate <span className="muted">(bpm)</span><input className="big-num" inputMode="numeric" value={bpm} onChange={(e) => setBpm(e.target.value)} placeholder="e.g. 62" autoFocus /></label>
        )}

        <div className="row">
          <label>Date<input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} /></label>
          <label>Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        </div>

        {st && (
          <p className={`bp-read ${st.tone}`} role="status">
            <StatusChip s={st} />
            <span>{bpNote(s!, d!)}</span>
          </p>
        )}
        {type === "bp" && <p className="muted small">For a steady reading: sit quietly for 5 minutes, feet flat, arm resting at heart level.</p>}
        {type === "rhr" && <p className="muted small">Best taken in the morning before getting up, or after sitting still for 5 minutes.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn full" type="submit" disabled={busy}>{busy ? "Saving…" : "Save reading"}</button>
      </form>
    </div>
  );
}

// Visit prep: the last 30 days in four boxes. Read-only.
export function VisitVitalsCard({ summary, heightCm }: { summary: VitalsSummary; heightCm: number | null }) {
  const { bp, weight, bmi, rhr } = summary;
  return (
    <div className="card visit-vitals">
      <div className="vitals-head">
        <h2>Vitals</h2>
        <span className="muted small">Last 30 days</span>
      </div>
      <div className="vital-grid">
        <div>
          <span>Blood pressure · avg</span>
          <b>{bp ? `${bp.systolic}/${bp.diastolic}` : "–"}</b>
          {bp && <em className={bp.highDays ? "warn" : ""}>{bp.highDays ? `${bp.highDays} of ${bp.days} ${bp.days === 1 ? "day" : "days"} high` : `${bp.days} ${bp.days === 1 ? "day" : "days"}, none high`}</em>}
        </div>
        <div>
          <span>Weight</span>
          <b>{weight ? <>{kgToLb(weight.kg).toFixed(1)} <small>lb</small></> : "–"}</b>
          {weight?.changeKg != null && weight.since && <em>{weightChangeLabel(weight.changeKg)} since {MON[Number(weight.since.slice(5, 7)) - 1]} {Number(weight.since.slice(8, 10))}</em>}
        </div>
        <div>
          <span>BMI</span>
          <b>{bmi ?? "–"}</b>
          <em>{heightCm ? `Height ${heightLabel(heightCm)}` : "Height not set"}</em>
        </div>
        <div>
          <span>Resting HR · avg</span>
          <b>{rhr ? <>{rhr.bpm} <small>bpm</small></> : "–"}</b>
          {rhr && <em>{rhr.days} {rhr.days === 1 ? "day" : "days"}</em>}
        </div>
      </div>
    </div>
  );
}
