import { useState } from "react";
import { HospitalReview, ImportDone } from "./HospitalReview";
import { toResults, type ImportRow } from "./lib/importRows";
import { applyRange, type Range } from "./lib/hospitalReview";
import type { Result } from "./lib/types";

// The review for PDFs and pasted text: the same summary-first screen as
// hospital imports, with the clinic name and values editable, and one Save.
export function ImportReview({
  rows,
  setRows,
  initialClinic,
  note,
  onSave,
  onCancel,
  onShowResults,
  againLabel = "Import another",
}: {
  rows: ImportRow[];
  setRows: (rows: ImportRow[]) => void;
  initialClinic: string;
  note?: string;
  onSave: (results: Result[]) => void;
  onCancel: () => void; // also "Import another" after saving
  onShowResults: () => void;
  againLabel?: string;
}) {
  const [clinic, setClinic] = useState(initialClinic);
  // A report is often one visit, so everything it holds starts ticked.
  const [range, setRange] = useState<Range>("all");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ labs: number; leftOut: number; from: string } | null>(null);

  if (done)
    return (
      <ImportDone
        from={done.from}
        labs={done.labs}
        meds={0}
        leftOut={done.leftOut}
        withMeds={false}
        onShowResults={onShowResults}
        onAgain={onCancel}
        againLabel={againLabel}
      />
    );

  return (
    <HospitalReview
      review={{ rows, labNote: note, meds: null, range }}
      setReview={(r) => {
        setErr(null);
        if (r.range !== range) {
          setRange(r.range);
          setRows(applyRange(rows, r.range));
        } else if (r.rows) setRows(r.rows);
      }}
      saving={false}
      error={err}
      title="Your report"
      backLabel="‹ Cancel"
      clinic={{ value: clinic, set: setClinic }}
      withMeds={false}
      onBack={onCancel}
      onSave={() => {
        const out = toResults(rows, clinic);
        if (typeof out === "string") return setErr(out);
        onSave(out);
        setDone({ labs: out.length, leftOut: rows.filter((r) => !r.include && !r.duplicate).length, from: clinic.trim() });
      }}
    />
  );
}
