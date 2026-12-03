import { useState } from "react";
import type { ImportRow } from "./lib/importRows";
import type { EpicMedication, HospitalServer } from "./lib/epic";
import { tickLatest } from "./lib/epic";
import { medicationSummary } from "./lib/medications";
import { friendlyDate } from "./lib/dates";
import { RANGES, applyRange, labCounts, monthYear, plural, saveLabel, type Range } from "./lib/hospitalReview";

export type MedPick = EpicMedication & { include: boolean };

export type Review = {
  rows: ImportRow[] | null; // null when the hospital shared no lab results with a number
  labNote?: string;
  meds: MedPick[] | null; // null when there are none, or they couldn't be read
  medNote?: string;
  server?: HospitalServer;
  range: Range;
};

// The one review for every hospital: a summary first, details only on tap,
// and one Save for lab results and medications together.
export function HospitalReview({
  review,
  setReview,
  saving,
  error,
  onSave,
  onBack,
  backLabel = "‹ All hospitals",
  title,
  clinic,
  withMeds = true,
}: {
  review: Review;
  setReview: (r: Review) => void;
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onBack: () => void;
  backLabel?: string;
  title?: string;
  // PDFs and pasted text: the clinic name can be changed, and values and missing dates edited.
  clinic?: { value: string; set: (v: string) => void };
  withMeds?: boolean;
}) {
  const editable = clinic !== undefined;
  const aiRead = (review.rows ?? []).some((r) => r.source === "ai");
  const [detail, setDetail] = useState<"labs" | "meds" | null>(null);
  const [latestN, setLatestN] = useState("");
  const rows = review.rows ?? [];
  const c = labCounts(rows);
  const meds = review.meds ?? [];
  const medsPicked = meds.filter((m) => m.include).length;
  const medsListed = meds.filter((m) => m.alreadyListed).length;
  const name = review.server?.name ?? clinic?.value ?? "your hospital";
  const rangeLabel = RANGES.find((r) => r.id === review.range)?.label.toLowerCase() ?? "";

  if (detail === "labs")
    return (
      <div className="hr">
        <button className="link hospital-back" onClick={() => setDetail(null)}>‹ Back to summary</button>
        <h3 className="hr-title">Lab results</h3>
        <p className="muted small">
          {c.ticked} of {c.total} ticked{review.range === "all" ? "" : ` · last ${rangeLabel}`}. Tap a marker to see each result.
        </p>
        <LabList rows={rows} setRows={(r) => setReview({ ...review, rows: r })} editable={editable} />
        {review.labNote && <p className="muted small">{review.labNote}</p>}
        {editable && <CheckNote ai={aiRead} />}
        <div className="hr-foot">
          <button className="btn" onClick={() => setDetail(null)}>Done</button>
        </div>
      </div>
    );

  if (detail === "meds")
    return (
      <div className="hr">
        <button className="link hospital-back" onClick={() => setDetail(null)}>‹ Back to summary</button>
        <h3 className="hr-title">Medications</h3>
        <p className="muted small">Active medications at {name}. Tick the ones to add to your list. You can edit them afterwards.</p>
        {meds.length > 1 && (
          <label className="meds-latest">
            Tick the latest
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={meds.length}
              placeholder="0"
              value={latestN}
              onChange={(e) => {
                setLatestN(e.target.value);
                const n = parseInt(e.target.value, 10);
                setReview({ ...review, meds: tickLatest(meds, Number.isFinite(n) && n > 0 ? n : 0) });
              }}
              aria-label="How many of the latest medications to tick"
            />
            medications
            <span className="meds-latest-count">{medsPicked} of {meds.length} ticked</span>
          </label>
        )}
        <div className="hr-list">
          {meds.map((m, i) => (
            <label className="hr-item" key={m.med.name}>
              <input
                type="checkbox"
                checked={m.include}
                onChange={(e) => setReview({ ...review, meds: meds.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)) })}
              />
              <span className="hr-item-text">
                <strong>{m.med.name}</strong>
                {medicationSummary(m.med) && <span className="muted"> · {medicationSummary(m.med)}</span>}
                <span className="muted small hr-item-sub">
                  {[m.prescribed && `prescribed ${friendlyDate(m.prescribed)}`, m.alreadyListed && "already in your list"].filter(Boolean).join(" · ")}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="hr-foot">
          <button className="btn" onClick={() => setDetail(null)}>Done</button>
        </div>
      </div>
    );

  const nothingNew = rows.length > 0 && c.saved === c.total;
  return (
    <div className="hr">
      <button className="link hospital-back" onClick={onBack}>{backLabel}</button>
      <h3 className="hr-title">{title ?? name}</h3>
      <p className="muted small">Here's what we found. Nothing is saved yet.</p>

      <div className="hr-hero">
        {rows.length === 0 ? (
          <>
            <strong>No lab results</strong>
            <span>{review.labNote ?? `${name} didn't share any lab results.`}</span>
          </>
        ) : nothingNew ? (
          <>
            <strong>You're up to date</strong>
            <span>All {plural(c.total, "lab result")} from {name} are already in nofr.</span>
          </>
        ) : (
          <>
            <strong>{plural(c.ticked, "new result")}</strong>
            <span>
              {review.range === "all" ? "All years" : `From the last ${rangeLabel}`}
              {c.ticked > 0 && ` · ${plural(c.markers, "marker")}`}
              {c.first && c.last && ` · ${monthYear(c.first)}${c.first.slice(0, 7) !== c.last.slice(0, 7) ? ` to ${monthYear(c.last)}` : ""}`}
            </span>
          </>
        )}
      </div>

      {rows.length > 0 && !nothingNew && (
        <>
          <p className="hr-k">How far back</p>
          <div className="hr-seg" role="radiogroup" aria-label="How far back">
            {RANGES.map((r) => (
              <button
                key={r.id}
                role="radio"
                aria-checked={review.range === r.id}
                className={review.range === r.id ? "on" : ""}
                onClick={() => review.rows && setReview({ ...review, range: r.id, rows: applyRange(review.rows, r.id) })}
              >
                {r.label}
              </button>
            ))}
          </div>
        </>
      )}

      {clinic && (
        <label className="hr-clinic">
          Clinic or lab
          <input value={clinic.value} onChange={(e) => clinic.set(e.target.value)} placeholder="e.g. Maple Ridge Clinic" />
        </label>
      )}

      <p className="hr-k">What will be saved</p>
      {rows.length > 0 && (
        <button className="hr-card" onClick={() => setDetail("labs")}>
          <span className="hr-ic" aria-hidden="true">🧪</span>
          <span className="hr-card-text">
            <strong>Lab results</strong>
            <span>
              {c.ticked} new{c.leftOut ? ` · ${c.leftOut} older or unticked left out` : ""}
            </span>
          </span>
          <span className="hr-chev" aria-hidden="true">›</span>
        </button>
      )}
      {!withMeds ? null : meds.length > 0 ? (
        <button className="hr-card" onClick={() => setDetail("meds")}>
          <span className="hr-ic" aria-hidden="true">💊</span>
          <span className="hr-card-text">
            <strong>Medications</strong>
            <span>{medsPicked ? `${medsPicked} picked · ${meds.length} active` : `None picked yet · ${meds.length} active`}</span>
          </span>
          {medsPicked ? <span className="hr-chev" aria-hidden="true">›</span> : <span className="hr-pill">Pick</span>}
        </button>
      ) : (
        <div className="hr-card hr-card-flat">
          <span className="hr-ic" aria-hidden="true">💊</span>
          <span className="hr-card-text">
            <strong>Medications</strong>
            <span>{review.medNote ?? "None shared."}</span>
          </span>
        </div>
      )}
      {(c.saved > 0 || medsListed > 0) && (
        <div className="hr-card hr-card-flat hr-card-dashed">
          <span className="hr-ic hr-ic-gray" aria-hidden="true">✓</span>
          <span className="hr-card-text">
            <strong>Already in nofr</strong>
            <span>{plural(c.saved, "result")}, {plural(medsListed, "medication")}</span>
          </span>
        </div>
      )}

      {editable && c.ticked > 0 && <CheckNote ai={aiRead} />}
      {error && <p className="hr-error" role="alert">{error}</p>}
      <div className="hr-foot">
        <button className="btn" disabled={saving || c.ticked + medsPicked === 0} onClick={onSave}>
          {saving ? "Saving…" : saveLabel(c.ticked, medsPicked)}
        </button>
      </div>
    </div>
  );
}

// Lab results by marker: a tick for the marker, a tiny trend line, and the
// count ticked. Tap the name to see and untick single results.
function LabList({ rows, setRows, editable }: { rows: ImportRow[]; setRows: (r: ImportRow[]) => void; editable: boolean }) {
  const edit = (i: number, patch: Partial<ImportRow>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const [open, setOpen] = useState<string | null>(null);
  const groups: { name: string; idx: number[] }[] = [];
  rows.forEach((r, i) => {
    const g = groups.find((x) => x.name === r.markerName);
    if (g) g.idx.push(i);
    else groups.push({ name: r.markerName, idx: [i] });
  });
  return (
    <div className="hr-list">
      {groups.map((g) => {
        const selectable = g.idx.filter((i) => !rows[i].duplicate);
        const on = g.idx.filter((i) => rows[i].include).length;
        const isOpen = open === g.name;
        return (
          <div className="hr-marker" key={g.name}>
            <div className="hr-item">
              <input
                type="checkbox"
                disabled={!selectable.length}
                checked={selectable.length > 0 && on === selectable.length}
                ref={(el) => { if (el) el.indeterminate = on > 0 && on < selectable.length; }}
                aria-label={`Include ${g.name} results`}
                onChange={(e) => setRows(rows.map((r, j) => (selectable.includes(j) ? { ...r, include: e.target.checked } : r)))}
              />
              <button className="hr-marker-name" onClick={() => setOpen(isOpen ? null : g.name)} aria-expanded={isOpen}>
                <strong>{g.name}</strong>
                {!selectable.length && <span className="muted small"> · already saved</span>}
              </button>
              <Spark values={g.idx.map((i) => Number(rows[i].value))} />
              <span className={`hr-pill${on ? "" : " gray"}`}>{on}</span>
            </div>
            {isOpen && (
              <div className="hr-rows">
                {g.idx.map((i) => {
                  const r = rows[i];
                  return (
                    <div className={`hr-row${r.duplicate ? " dim" : ""}`} key={i}>
                      <input
                        type="checkbox"
                        disabled={r.duplicate}
                        checked={r.include}
                        aria-label={`Include ${r.markerName} ${r.reportDate}`}
                        onChange={(e) => edit(i, { include: e.target.checked })}
                      />
                      <span className="hr-row-date">
                        {r.reportDate ? friendlyDate(r.reportDate) : editable ? (
                          <input type="date" max={new Date().toLocaleDateString("en-CA")} aria-label={`Date for ${r.markerName}`} value={r.reportDate} onChange={(e) => edit(i, { reportDate: e.target.value })} />
                        ) : "No date"}
                        {r.printedName !== r.markerName && <small className="muted"> {r.printedName}</small>}
                      </span>
                      <span className="hr-row-val">
                        {editable && !r.duplicate ? (
                          <input className="hr-value" inputMode="decimal" aria-label={`${r.markerName} value`} value={r.value} onChange={(e) => edit(i, { value: e.target.value })} />
                        ) : (
                          r.value
                        )}{" "}
                        <span className="muted small">{r.unit}</span>
                        {r.flag && <span className="hr-flag">{r.flag}</span>}
                      </span>
                      {r.duplicate && <span className="muted small">saved</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  const v = values.filter(Number.isFinite);
  if (v.length < 2) return <span className="hr-spark" aria-hidden="true" />;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const pts = v
    .map((x, i) => `${((i / (v.length - 1)) * 52 + 1).toFixed(1)},${(hi === lo ? 9 : 16 - ((x - lo) / (hi - lo)) * 14).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="hr-spark" viewBox="0 0 54 18" aria-hidden="true">
      <polyline fill="none" stroke="#1d5fb8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

function CheckNote({ ai }: { ai: boolean }) {
  return ai ? (
    <p className="check-note ai" role="note">
      <strong>Read by AI.</strong> AI can misread dates and numbers. Open Lab results and check each date and value against your report.
    </p>
  ) : (
    <p className="check-note" role="note">Please check each date and value against your report before saving.</p>
  );
}

// After Save, for every import: what was saved, then where to go next.
export function ImportDone({
  from,
  labs,
  meds,
  leftOut,
  problem,
  withMeds = true,
  onShowResults,
  onAgain,
  againLabel,
}: {
  from?: string;
  labs: number;
  meds: number;
  leftOut: number;
  problem?: string;
  withMeds?: boolean;
  onShowResults: () => void;
  onAgain: () => void;
  againLabel: string;
}) {
  return (
    <div className="hr hr-done">
      <div className="hr-ok" aria-hidden="true">✓</div>
      <h3 className="hr-title">{labs || meds ? "All saved" : "Nothing saved"}</h3>
      {from && <p className="muted small">From {from}</p>}
      <div className="hr-sum">
        <div><span>Lab results</span><b>{labs} saved</b></div>
        {withMeds && <div><span>Medications</span><b>{meds} added</b></div>}
        {leftOut > 0 && <div><span>Older or unticked, left out</span><b>{leftOut}</b></div>}
      </div>
      {problem && <p className="hr-error" role="alert">{problem}</p>}
      <p className="muted small">You can import again any time. Results already in nofr are skipped, so you only see what's new.</p>
      <div className="hr-foot hr-foot-stack">
        <button className="btn" onClick={onShowResults}>See my results</button>
        <button className="link" onClick={onAgain}>{againLabel}</button>
      </div>
    </div>
  );
}
