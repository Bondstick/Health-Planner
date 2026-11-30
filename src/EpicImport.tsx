import { useEffect, useRef, useState } from "react";
import { ImportReview } from "./ImportReview";
import type { MedicationsState } from "./Medications";
import {
  EPIC_SANDBOX,
  epicClientId,
  fetchActiveMedicationRequests,
  fetchLabObservations,
  finishEpicSignIn,
  hasEpicReturn,
  medicationRequestsToMeds,
  observationsToRows,
  startEpicSignIn,
  type EpicMedication,
} from "./lib/epic";
import { cleanMedication, medicationSummary } from "./lib/medications";
import { toImportRows, type ImportRow } from "./lib/importRows";
import type { Result } from "./lib/types";

type MedPick = EpicMedication & { include: boolean };

type Review = {
  rows: ImportRow[] | null; // null once saved or cancelled
  labNote?: string;
  meds: MedPick[] | null; // null once added or skipped
  medNote?: string;
};

type State =
  | { step: "idle" }
  | { step: "working"; what: string }
  | { step: "review"; review: Review }
  | { step: "error"; message: string };

// Connect MyChart (Epic). Sign in there and approve sharing, then check the lab
// results and medications here before anything is saved.
export function EpicImport({
  existing,
  medications,
  onSave,
}: {
  existing: Result[];
  medications: MedicationsState;
  onSave: (rows: Result[]) => void;
}) {
  const [state, setState] = useState<State>(() =>
    hasEpicReturn() ? { step: "working", what: "Finishing MyChart sign-in…" } : { step: "idle" },
  );
  const [medErr, setMedErr] = useState<string | null>(null);
  const [addingMeds, setAddingMeds] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!hasEpicReturn() || started.current) return;
    started.current = true;
    (async () => {
      try {
        const session = await finishEpicSignIn();
        setState({ step: "working", what: "Getting your lab results and medications from MyChart…" });
        const [obs, medReqs] = await Promise.all([
          fetchLabObservations(session),
          // Medications are a bonus: if they fail, the lab results still come through.
          fetchActiveMedicationRequests(session).catch((e: Error) => e),
        ]);
        const { rows, unreadable } = observationsToRows(obs);
        const review: Review = {
          rows: rows.length ? toImportRows(rows, existing, "epic") : null,
          labNote: rows.length
            ? unreadable.length
              ? `Not added (no number): ${unreadable.slice(0, 5).join(", ")}${unreadable.length > 5 ? "…" : ""}`
              : undefined
            : "MyChart didn't share any lab results with a number.",
          meds: null,
        };
        if (medReqs instanceof Error) {
          review.medNote = `Couldn't get medications (${medReqs.message}).`;
        } else {
          const meds = medicationRequestsToMeds(medReqs, medications.meds);
          if (meds.length) review.meds = meds.map((m) => ({ ...m, include: !m.alreadyListed }));
          else review.medNote = "MyChart didn't share any active medications.";
        }
        setState({ step: "review", review });
      } catch (e) {
        setState({ step: "error", message: (e as Error).message || "Something went wrong with MyChart." });
      }
    })();
    // Runs once, on the way back from MyChart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect() {
    setState({ step: "working", what: "Opening MyChart…" });
    try {
      await startEpicSignIn(EPIC_SANDBOX);
    } catch (e) {
      setState({ step: "error", message: `Couldn't open MyChart (${(e as Error).message}).` });
    }
  }

  // Close the review once both parts are saved or skipped.
  function update(review: Review) {
    setState(review.rows === null && review.meds === null ? { step: "idle" } : { step: "review", review });
  }

  async function addMeds(review: Review) {
    const picked = (review.meds ?? []).filter((m) => m.include);
    setAddingMeds(true);
    setMedErr(null);
    const failed: MedPick[] = [];
    for (const m of picked) {
      const c = cleanMedication(m.med);
      if (!("med" in c) || !(await medications.onSave(c.med))) failed.push(m);
    }
    setAddingMeds(false);
    if (failed.length) {
      setMedErr(`Couldn't add ${failed.map((m) => m.med.name).join(", ")}. Please try again.`);
      update({ ...review, meds: failed });
    } else {
      update({ ...review, meds: null });
    }
  }

  const review = state.step === "review" ? state.review : null;

  return (
    <div className="card report-card">
      <h2>Connect MyChart</h2>
      {(state.step === "idle" || state.step === "error") && (
        <>
          <p className="muted">
            Sign in to MyChart and approve sharing. Your lab results and medications come straight from your health system, and
            you check them here before anything is saved. Health Planner only reads. It never changes anything in MyChart.
          </p>
          <p className="muted small">Test mode: this connects to {EPIC_SANDBOX.name}, not a real hospital yet.</p>
          {epicClientId ? (
            <button className="btn" onClick={connect}>Connect MyChart</button>
          ) : (
            <p className="muted small">MyChart isn't set up for this site yet (VITE_EPIC_CLIENT_ID is missing).</p>
          )}
          {state.step === "error" && <p className="muted">{state.message}</p>}
        </>
      )}
      {state.step === "working" && <p className="muted">{state.what}</p>}
      {review && (
        <>
          <h3>Lab results</h3>
          {review.rows ? (
            <ImportReview
              rows={review.rows}
              setRows={(rows) => update({ ...review, rows })}
              initialClinic="MyChart"
              note={review.labNote}
              onSave={(rows) => { onSave(rows); update({ ...review, rows: null, labNote: undefined }); }}
              onCancel={() => update({ ...review, rows: null, labNote: undefined })}
            />
          ) : (
            <p className="muted">{review.labNote ?? "Done."}</p>
          )}

          <h3>Medications</h3>
          {review.meds ? (
            <div className="epic-meds">
              <p className="muted small">Active medications in MyChart. Tick the ones to add to your list. You can edit them afterwards.</p>
              {review.meds.map((m, i) => (
                <label className="row epic-med" key={m.med.name}>
                  <input
                    type="checkbox"
                    checked={m.include}
                    onChange={(e) =>
                      update({ ...review, meds: review.meds!.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)) })
                    }
                  />
                  <span>
                    <strong>{m.med.name}</strong>
                    {medicationSummary(m.med) && <span className="muted"> · {medicationSummary(m.med)}</span>}
                    {m.alreadyListed && <span className="muted small"> (already in your list)</span>}
                  </span>
                </label>
              ))}
              <div className="row">
                <button
                  className="btn"
                  disabled={addingMeds || !review.meds.some((m) => m.include)}
                  onClick={() => addMeds(review)}
                >
                  {addingMeds ? "Adding…" : `Add ${review.meds.filter((m) => m.include).length} ${review.meds.filter((m) => m.include).length === 1 ? "medication" : "medications"}`}
                </button>
                <button className="btn secondary" disabled={addingMeds} onClick={() => update({ ...review, meds: null, medNote: undefined })}>
                  Skip
                </button>
              </div>
              {medErr && <p className="muted">{medErr}</p>}
            </div>
          ) : (
            <p className="muted">{review.medNote ?? "Done."}</p>
          )}
        </>
      )}
    </div>
  );
}
