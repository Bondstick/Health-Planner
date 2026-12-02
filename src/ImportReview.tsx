import { useState } from "react";
import { toResults, type ImportRow } from "./lib/importRows";
import type { Result } from "./lib/types";
import { friendlyDate } from "./lib/dates";

// The one check before anything is saved: every row read from a report, with
// its own range and flag. Rows already saved are shown but unticked.
export function ImportReview({
  rows,
  setRows,
  initialClinic,
  note,
  onSave,
  onCancel,
}: {
  rows: ImportRow[];
  setRows: (rows: ImportRow[]) => void;
  initialClinic: string;
  note?: string;
  onSave: (results: Result[]) => void;
  onCancel: () => void;
}) {
  const [clinic, setClinic] = useState(initialClinic);
  const [err, setErr] = useState<string | null>(null);
  const ticked = rows.filter((r) => r.include).length;
  const dupes = rows.filter((r) => r.duplicate).length;
  const dates = new Set(rows.map((r) => r.reportDate).filter(Boolean)).size;
  const markers = new Set(rows.map((r) => r.markerName)).size;
  const update = (i: number, patch: Partial<ImportRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function save() {
    const out = toResults(rows, clinic);
    if (typeof out === "string") return setErr(out);
    setErr(null);
    onSave(out);
  }

  return (
    <div className="import-review">
      <p className="muted small">
        Found {rows.length} results for {markers} markers on {dates} {dates === 1 ? "date" : "dates"}.
        {dupes > 0 && ` ${dupes} are already saved, so they are unticked.`} Check each row before saving.
      </p>
      {note && <p className="muted small">{note}</p>}
      <label>Clinic or lab
        <input value={clinic} onChange={(e) => setClinic(e.target.value)} placeholder="e.g. Maple Ridge Clinic" />
      </label>
      <div className="review-scroll">
        <table className="review-table">
          <thead>
            <tr>
              <th aria-label="Include" />
              <th>Marker</th>
              <th>Date</th>
              <th>Value</th>
              <th>Normal range</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.markerName}|${r.reportDate}|${i}`} className={r.include ? "" : "skipped-row"}>
                <td>
                  <input type="checkbox" checked={r.include} aria-label={`Include ${r.markerName} ${r.reportDate}`} onChange={(e) => update(i, { include: e.target.checked })} />
                </td>
                <td>
                  {r.markerName}
                  {r.printedName !== r.markerName && <small className="printed-name">{r.printedName}</small>}
                  {r.duplicate && <small className="printed-name">Already saved</small>}
                </td>
                <td>
                  {(r.reportDate && friendlyDate(r.reportDate)) || (
                    <input type="date" aria-label={`Date for ${r.markerName}`} value={r.reportDate} onChange={(e) => update(i, { reportDate: e.target.value })} />
                  )}
                </td>
                <td>
                  <span className="value-cell">
                    <input inputMode="decimal" aria-label={`${r.markerName} value`} value={r.value} onChange={(e) => update(i, { value: e.target.value })} />
                    <small>{r.unit}</small>
                  </span>
                  {r.flag && <span className="badge out">{r.flag}</span>}
                </td>
                <td className="muted">{r.rangeText || "Not given"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.source === "ai") ? (
        <p className="check-note ai" role="note">
          <strong>Read by AI.</strong> AI can misread dates and numbers. Please check every date and value against your report before saving.
        </p>
      ) : (
        <p className="check-note" role="note">Please check each date and value against your report before saving.</p>
      )}
      <div className="row">
        <button className="btn" disabled={ticked === 0} onClick={save}>Save {ticked} {ticked === 1 ? "result" : "results"}</button>
        <button className="btn secondary" onClick={onCancel}>Cancel</button>
      </div>
      {err && <p className="muted">{err}</p>}
    </div>
  );
}
