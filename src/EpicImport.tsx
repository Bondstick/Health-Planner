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
  onEpicPopupReturn,
  waitingForEpicPopup,
  forgetEpicSignIn,
  medicationRequestsToMeds,
  observationsToRows,
  startEpicSignIn,
  type EpicMedication,
} from "./lib/epic";
import { cleanMedication, medicationSummary } from "./lib/medications";
import { toImportRows, type ImportRow } from "./lib/importRows";
import type { Result } from "./lib/types";

// The last review or error, kept while you visit other pages.
let kept: State | null = null;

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
  uid,
  existing,
  medications,
  onSave,
}: {
  uid: string;
  existing: Result[];
  medications: MedicationsState;
  onSave: (rows: Result[]) => void;
}) {
  const [state, setStateRaw] = useState<State>(() =>
    hasEpicReturn() ? { step: "working", what: "Finishing MyChart sign-in…" } : kept ?? { step: "idle" },
  );
  // Results and errors outlive a trip to another page (this card is rebuilt when
  // you come back to My Data), so nothing from MyChart is lost by switching pages.
  const setState = (next: State | ((s: State) => State)) => {
    setStateRaw((prev) => {
      const s = typeof next === "function" ? next(prev) : next;
      kept = s.step === "review" || s.step === "error" ? s : null;
      return s;
    });
  };
  const [medErr, setMedErr] = useState<string | null>(null);
  const [addingMeds, setAddingMeds] = useState(false);
  const [connectedAt, setConnectedAt] = useState<string | null>(() => readConnectedAt(uid));
  const started = useRef(false);
  const stopWaiting = useRef<(() => void) | null>(null);
  // The latest lists, for when the small window reports back later.
  const latest = useRef({ existing, meds: medications.meds });
  latest.current = { existing, meds: medications.meds };

  async function finish() {
    if (started.current) return;
    started.current = true;
    setState({ step: "working", what: "Finishing MyChart sign-in…" });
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
        rows: rows.length ? toImportRows(rows, latest.current.existing, "epic") : null,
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
        const meds = medicationRequestsToMeds(medReqs, latest.current.meds);
        if (meds.length) review.meds = meds.map((m) => ({ ...m, include: !m.alreadyListed }));
        else review.medNote = "MyChart didn't share any active medications.";
      }
      const now = new Date().toISOString();
      try {
        localStorage.setItem(CONNECTED_KEY + uid, now);
      } catch {
        // Storage blocked: the status still shows until the page reloads.
      }
      setConnectedAt(now);
      kept = { step: "review", review };
      setState({ step: "review", review });
    } catch (e) {
      kept = { step: "error", message: (e as Error).message || "Something went wrong with MyChart." };
      setState(kept);
    } finally {
      started.current = false;
    }
  }

  // Back from MyChart after a full-page sign-in, or back on My Data while the
  // small window is still out: carry on where it left off.
  useEffect(() => {
    if (hasEpicReturn()) void finish();
    else if (waitingForEpicPopup()) waitForPopup();
    return () => stopWaiting.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function connect() {
    stopWaiting.current?.();
    try {
      const popup = startEpicSignIn(EPIC_SANDBOX);
      if (!popup) {
        setState({ step: "working", what: "Opening MyChart…" });
        return;
      }
      waitForPopup();
    } catch (e) {
      setState({ step: "error", message: `Couldn't open MyChart (${(e as Error).message}).` });
    }
  }

  function waitForPopup() {
    stopWaiting.current?.();
    setState({ step: "working", what: "Sign in to MyChart in the small window…" });
      const stop = onEpicPopupReturn(() => {
        stopWaiting.current?.();
        void finish();
      });
      // A window that went through Epic's pages can look closed even while it's
      // open, so don't guess: wait (with a Cancel button), and give up after 10 minutes.
      const timeout = window.setTimeout(() => {
        stopWaiting.current?.();
        setState({ step: "error", message: "No answer came back from the MyChart window. Please try again." });
      }, 10 * 60 * 1000);
      stopWaiting.current = () => {
        stop();
        window.clearTimeout(timeout);
        stopWaiting.current = null;
      };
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
      <h2>{connectedAt ? "MyChart" : "Connect MyChart"}</h2>
      {connectedAt && state.step !== "working" && (
        <p className="epic-connected" role="status">
          <span aria-hidden="true">✓</span> Connected to MyChart · last import {whenText(connectedAt)}
        </p>
      )}
      {(state.step === "idle" || state.step === "error") && (
        <>
          <p className="muted">
            Sign in to MyChart and approve sharing. Your lab results and medications come straight from your health system, and
            you check them here before anything is saved. nofr only reads. It never changes anything in MyChart.
          </p>
          <p className="muted small">Test mode: this connects to {EPIC_SANDBOX.name}, not a real hospital yet.</p>
          {epicClientId ? (
            <button className="btn" onClick={connect}>{connectedAt ? "Import again from MyChart" : "Connect MyChart"}</button>
          ) : (
            <p className="muted small">MyChart isn't set up for this site yet (VITE_EPIC_CLIENT_ID is missing).</p>
          )}
          {state.step === "error" && <p className="muted">{state.message}</p>}
        </>
      )}
      {state.step === "working" && (
        <>
          <p className="muted">{state.what}</p>
          {stopWaiting.current && (
            <button
              className="btn secondary"
              onClick={() => {
                stopWaiting.current?.();
                forgetEpicSignIn();
                setState({ step: "idle" });
              }}
            >
              Cancel
            </button>
          )}
        </>
      )}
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

// When the last MyChart import worked. Only the time is kept on this device, never the sign-in.
const CONNECTED_KEY = "epic-last-connected:";

export function readConnectedAt(uid: string): string | null {
  try {
    return localStorage.getItem(CONNECTED_KEY + uid);
  } catch {
    return null;
  }
}

export function whenText(iso: string): string {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
