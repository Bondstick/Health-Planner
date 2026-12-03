import { useEffect, useRef, useState } from "react";
import { ImportReview } from "./ImportReview";
import type { MedicationsState } from "./Medications";
import {
  HOSPITALS,
  SYSTEM_NAMES,
  clientIdFor,
  pendingServer,
  type HospitalServer,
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
  tickLatest,
  type EpicMedication,
} from "./lib/epic";
import { cleanMedication, medicationSummary } from "./lib/medications";
import { toImportRows, type ImportRow } from "./lib/importRows";
import type { Result } from "./lib/types";
import { resultKey } from "./lib/storage";

// The last review or error, kept while you visit other pages.
let kept: State | null = null;

type MedPick = EpicMedication & { include: boolean };

type Review = {
  rows: ImportRow[] | null; // null once saved or cancelled
  labNote?: string;
  meds: MedPick[] | null; // null once added or skipped
  medNote?: string;
  server?: HospitalServer;
};

// The hospital last picked, kept while you visit other pages.
let keptPick: HospitalServer | null = null;

type State =
  | { step: "idle" }
  | { step: "working"; what: string }
  | { step: "review"; review: Review }
  | { step: "error"; message: string };

// Connect hospital: MyChart (Epic) or MU Health Care (Oracle Health). Pick one,
// sign in there and approve sharing, then check the lab results and medications
// here before anything is saved.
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
    hasEpicReturn()
      ? { step: "working", what: `Finishing ${(pendingServer() ?? HOSPITALS[0]).portal} sign-in…` }
      : kept
        ? refreshKept(kept, existing)
        : { step: "idle" },
  );
  const [picked, setPicked] = useState<HospitalServer>(() => pendingServer() ?? keptPick ?? HOSPITALS[0]);
  const pick = (h: HospitalServer) => {
    keptPick = h;
    setPicked(h);
  };
  // Results and errors outlive a trip to another page (this card is rebuilt when
  // you come back to My Data), so nothing from the hospital is lost by switching
  // pages. The copy is updated straight away, not inside React's update, because
  // saving results closes this sheet before React would get to it.
  const setState = (next: State) => {
    kept = next.step === "review" || next.step === "error" ? next : null;
    setStateRaw(next);
  };
  const [medErr, setMedErr] = useState<string | null>(null);
  const [latestN, setLatestN] = useState("");
  const [addingMeds, setAddingMeds] = useState(false);
  const started = useRef(false);
  const stopWaiting = useRef<(() => void) | null>(null);
  // The latest lists, for when the small window reports back later.
  const latest = useRef({ existing, meds: medications.meds });
  latest.current = { existing, meds: medications.meds };

  async function finish() {
    if (started.current) return;
    started.current = true;
    const portal = (pendingServer() ?? picked).portal;
    setState({ step: "working", what: `Finishing ${portal} sign-in…` });
    try {
      const session = await finishEpicSignIn();
      setState({ step: "working", what: `Getting your lab results and medications from ${session.server.portal}…` });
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
          : `${session.server.portal} didn't share any lab results with a number.`,
        meds: null,
      };
      if (medReqs instanceof Error) {
        review.medNote = `Couldn't get medications (${medReqs.message}).`;
      } else {
        const meds = medicationRequestsToMeds(medReqs, latest.current.meds);
        // Nothing is ticked to start: you tick them, or type how many of the latest to tick.
        if (meds.length) review.meds = tickLatest(meds.map((m) => ({ ...m, include: false })), 0);
        else review.medNote = `${session.server.portal} didn't share any active medications.`;
      }
      const now = new Date().toISOString();
      try {
        localStorage.setItem(CONNECTED_KEY + uid, now);
        localStorage.setItem(CONNECTED_KEY + uid + ":" + session.server.id, now);
      } catch {
        // Storage blocked: the status still shows until the page reloads.
      }
      review.server = session.server;
      kept = { step: "review", review };
      setState({ step: "review", review });
    } catch (e) {
      kept = { step: "error", message: (e as Error).message || "Something went wrong with the hospital sign-in." };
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
    const h = picked;
    setState({ step: "working", what: `Opening ${h.portal}…` });
    startEpicSignIn(h).then(
      (popup) => {
        if (popup) waitForPopup();
      },
      (e: Error) => setState({ step: "error", message: `Couldn't open ${h.portal} (${e.message}).` }),
    );
  }

  function waitForPopup() {
    stopWaiting.current?.();
    const portal = (pendingServer() ?? picked).portal;
    setState({ step: "working", what: `Sign in to ${portal} in the small window…` });
      const stop = onEpicPopupReturn(() => {
        stopWaiting.current?.();
        void finish();
      });
      // A window that went through Epic's pages can look closed even while it's
      // open, so don't guess: wait (with a Cancel button), and give up after 10 minutes.
      const timeout = window.setTimeout(() => {
        stopWaiting.current?.();
        setState({ step: "error", message: `No answer came back from the ${portal} window. Please try again.` });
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
      update({ ...review, meds: null, medNote: `Added ${picked.length} ${picked.length === 1 ? "medication" : "medications"} to your list.` });
    }
  }

  const review = state.step === "review" ? state.review : null;

  return (
    <div className="card report-card">
      <h2>Connect hospital</h2>
      {(state.step === "idle" || state.step === "error") && (
        <>
          <p className="muted">
            Sign in to your hospital's patient portal and approve sharing. You check every lab result and medication here
            before anything is saved. nofr only reads. It never changes anything at your hospital.
          </p>
          <div className="hospital-picks" role="radiogroup" aria-label="Hospital">
            {(Object.keys(SYSTEM_NAMES) as HospitalServer["vendor"][]).map((vendor) => (
              <div className="hospital-group" key={vendor}>
                <p className="hospital-system">{SYSTEM_NAMES[vendor]}</p>
                {HOSPITALS.filter((h) => h.vendor === vendor).map((h) => {
                  const last = readConnectedAt(uid, h.id);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      role="radio"
                      aria-checked={picked.id === h.id}
                      className={`hospital-pick${picked.id === h.id ? " on" : ""}`}
                      onClick={() => pick(h)}
                    >
                      <span className="hospital-radio" aria-hidden="true" />
                      <span className="hospital-text">
                        <strong>
                          {h.name}
                          {last && <span className="hospital-tag">Connected</span>}
                        </strong>
                        <span className="muted small">{last ? `${h.sub} · last import ${whenText(last)}` : h.sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {clientIdFor(picked) ? (
            <button className="btn hospital-go" onClick={connect}>
              Continue to {picked.name}
            </button>
          ) : (
            <p className="muted small">
              {picked.name} isn't set up for this site yet ({picked.vendor === "oracle" ? "VITE_CERNER_CLIENT_ID" : "VITE_EPIC_CLIENT_ID"} is missing).
            </p>
          )}
          <p className="muted small">nofr reads lab results, medications and your name only. It never sees your portal password.</p>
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
              initialClinic={review.server?.name ?? "MyChart"}
              note={review.labNote}
              onSave={(rows) => {
                const n = Array.isArray(rows) ? rows.length : 0;
                update({ ...review, rows: null, labNote: `Saved ${n} ${n === 1 ? "result" : "results"}.` });
                onSave(rows);
              }}
              onCancel={() => update({ ...review, rows: null, labNote: undefined })}
            />
          ) : (
            <p className="muted">{review.labNote ?? "Done."}</p>
          )}

          <h3>Medications</h3>
          {review.meds ? (
            <div className="epic-meds">
              {review.meds.length > 1 && (
                <label className="meds-latest">
                  Tick the latest
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={review.meds.length}
                    placeholder="0"
                    value={latestN}
                    onChange={(e) => {
                      setLatestN(e.target.value);
                      const n = parseInt(e.target.value, 10);
                      update({ ...review, meds: tickLatest(review.meds!, Number.isFinite(n) && n > 0 ? n : 0) });
                    }}
                    aria-label="How many of the latest medications to tick"
                  />
                  medications
                  <span className="meds-latest-count">
                    {review.meds.filter((m) => m.include).length} of {review.meds.length} ticked
                  </span>
                </label>
              )}
              <p className="muted small">Active medications in {review.server?.portal ?? "MyChart"}. Tick the ones to add to your list. You can edit them afterwards.</p>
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
                    {m.prescribed && <span className="muted small"> · prescribed {m.prescribed}</span>}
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
                <button className="btn secondary" disabled={addingMeds} onClick={() => update({ ...review, meds: null, medNote: "Skipped." })}>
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

// When the last hospital import worked (any hospital, or one by id). Only the
// time is kept on this device, never the sign-in.
const CONNECTED_KEY = "epic-last-connected:";

export function readConnectedAt(uid: string, hospitalId?: string): string | null {
  try {
    const any = localStorage.getItem(CONNECTED_KEY + uid);
    if (!hospitalId) return any;
    // Imports from before the picker were all from the Epic sandbox.
    return localStorage.getItem(CONNECTED_KEY + uid + ":" + hospitalId) ?? (hospitalId === "epic-sandbox" ? any : null);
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

// A review kept from before may be out of date: results saved since then show
// as already saved and unticked, and a list that's all saved is closed.
function refreshKept(s: State, existing: Result[]): State {
  if (s.step !== "review" || !s.review.rows) return s;
  const saved = new Set(existing.map(resultKey));
  const rows = s.review.rows.map((r) => {
    const v = Number(r.value);
    const dup = Number.isFinite(v) && saved.has(resultKey({ markerName: r.markerName, reportDate: r.reportDate, value: v }));
    return dup ? { ...r, duplicate: true, include: false } : r;
  });
  const review = rows.every((r) => r.duplicate)
    ? { ...s.review, rows: null, labNote: "These results are saved." }
    : { ...s.review, rows };
  return { step: "review", review };
}
