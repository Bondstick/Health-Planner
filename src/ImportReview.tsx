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
  // One group per marker, in the order the report listed them. The first is open.
  const groups: { name: string; idx: number[] }[] = [];
  rows.forEach((r, i) => {
    const g = groups.find((x) => x.name === r.markerName);
    if (g) g.idx.push(i);
    else groups.push({ name: r.markerName, idx: [i] });
  });
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(groups.slice(0, 1).map((g) => g.name)));
  const toggle = (name: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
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
        {dupes > 0 && ` ${dupes} are already saved, so they are unticked.`} Open each marker to check its rows.
      </p>
      {note && <p className="muted small">{note}</p>}
      <label>Clinic or lab
        <input value={clinic} onChange={(e) => setClinic(e.target.value)} placeholder="e.g. Maple Ridge Clinic" />
      </label>
      <div className="review-groups">
        {groups.map((g) => {
          const isOpen = openGroups.has(g.name);
          const on = g.idx.filter((i) => rows[i].include).length;
          const range = rows[g.idx[g.idx.length - 1]].rangeText;
          return (
            <div className="rg" key={g.name}>
              <div className="rg-h">
                <input
                  type="checkbox"
                  checked={on === g.idx.length}
                  ref={(el) => { if (el) el.indeterminate = on > 0 && on < g.idx.length; }}
                  aria-label={`Include all ${g.name} results`}
                  onChange={(e) => setRows(rows.map((r, j) => (g.idx.includes(j) ? { ...r, include: e.target.checked } : r)))}
                />
                <button className="rg-toggle" onClick={() => toggle(g.name)} aria-expanded={isOpen}>
                  <span className="rg-name">
                    <b>{g.name}</b>
                    {range && <span> · Normal {range}</span>}
                  </span>
                  <span className="rg-count">{g.idx.length} {g.idx.length === 1 ? "result" : "results"} {isOpen ? "⌄" : "›"}</span>
                </button>
              </div>
              {isOpen && g.idx.map((i) => {
                const r = rows[i];
                return (
                  <div className={r.include ? "rr" : "rr skipped-row"} key={`${r.reportDate}|${i}`}>
                    <input type="checkbox" checked={r.include} aria-label={`Include ${r.markerName} ${r.reportDate}`} onChange={(e) => update(i, { include: e.target.checked })} />
                    <span className="rr-date">
                      {(r.reportDate && friendlyDate(r.reportDate)) || (
                        <input type="date" max={new Date().toLocaleDateString("en-CA")} aria-label={`Date for ${r.markerName}`} value={r.reportDate} onChange={(e) => update(i, { reportDate: e.target.value })} />
                      )}
                      {r.printedName !== r.markerName && <small className="printed-name">{r.printedName}</small>}
                      {r.duplicate && <small className="printed-name">Already saved</small>}
                      {r.rangeText && r.rangeText !== range && <small className="printed-name">Normal {r.rangeText}</small>}
                    </span>
                    <input className="rr-value" inputMode="decimal" aria-label={`${r.markerName} value`} value={r.value} onChange={(e) => update(i, { value: e.target.value })} />
                    <span className="rr-unit">{r.unit}</span>
                    {r.flag ? <span className="badge out">{r.flag}</span> : <span className="rr-flag-space" />}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {rows.some((r) => r.source === "ai") ? (
        <p className="check-note ai" role="note">
          <strong>Read by AI.</strong> AI can misread dates and numbers. Please check every date and value against your report before saving.
        </p>
      ) : (
        <p className="check-note" role="note">Please check each date and value against your report before saving.</p>
      )}
      {err && <p className="muted">{err}</p>}
      {/* Stays at the bottom of the screen while you scroll the list. */}
      <div className="review-savebar">
        <span className="muted small">{ticked} of {rows.length}</span>
        <button className="btn secondary" onClick={onCancel}>Cancel</button>
        <button className="btn" disabled={ticked === 0} onClick={save}>Save {ticked} {ticked === 1 ? "result" : "results"}</button>
      </div>
    </div>
  );
}
