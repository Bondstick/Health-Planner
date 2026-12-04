import { useEffect, useRef, useState } from "react";
import { HospitalReview, ImportDone, type Review } from "./HospitalReview";
import { DEFAULT_RANGE, applyRange } from "./lib/hospitalReview";
import { toResults } from "./lib/importRows";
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
} from "./lib/epic";
import { cleanMedication } from "./lib/medications";
import { toImportRows } from "./lib/importRows";
import type { Result } from "./lib/types";
import { resultKey } from "./lib/storage";

// The last review or error, kept while you visit other pages.
let kept: State | null = null;

type Done = { server?: HospitalServer; labs: number; meds: number; leftOut: number; problem?: string };

// The hospital last picked, kept while you visit other pages.
let keptPick: HospitalServer | null = null;
let browsingRef = false;

type State =
  | { step: "idle" }
  | { step: "working"; what: string; progress?: string }
  | { step: "review"; review: Review }
  | { step: "done"; done: Done }
  | { step: "error"; message: string };

// Connect hospital: MyChart (Epic) or MU Health Care (Oracle Health). Pick one,
// sign in there and approve sharing, then check the lab results and medications
// here before anything is saved.
export function EpicImport({
  uid,
  existing,
  medications,
  onSave,
  onShowResults,
  onDeleteResults,
  mode = "test",
}: {
  // "test": the Epic and Oracle test hospitals, for everyone.
  // "production": real hospitals, for accounts on the server's list.
  mode?: "test" | "production";
  uid: string;
  existing: Result[];
  medications: MedicationsState;
  onSave: (rows: Result[]) => void;
  onShowResults: () => void;
  onDeleteResults: (clinicNames: string[]) => void;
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
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Looking at the hospital list while a review waits ("‹ All hospitals").
  const [browsing, setBrowsing] = useState(() => browsingRef);
  const showList = (b: boolean) => {
    browsingRef = b;
    setBrowsing(b);
  };
  const [, bump] = useState(0);
  // "Delete results from this hospital": asks first, then removes its lab results
  // (by the clinic name they were saved under) and the medications tagged with it.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  function fromHospital(h: HospitalServer) {
    const names = clinicNamesFor(h);
    return {
      names,
      results: existing.filter((r) => names.includes(r.clinicName.trim().toLowerCase())),
      meds: medications.meds.filter((m) => m.source === h.id),
    };
  }
  async function deleteFrom(h: HospitalServer) {
    const { names, results, meds } = fromHospital(h);
    setDeleting(true);
    if (results.length) onDeleteResults(names);
    let failed = 0;
    for (const m of meds) if (!(await medications.onRemove(m.id))) failed++;
    setDeleting(false);
    setConfirmDelete(null);
    setDeleteNote(
      `Deleted ${results.length} ${results.length === 1 ? "result" : "results"} and ${meds.length - failed} ${meds.length - failed === 1 ? "medication" : "medications"} from ${h.name}.` +
        (failed ? ` ${failed} couldn't be removed; please try again.` : ""),
    );
  }
  function disconnect(h: HospitalServer) {
    forgetConnected(uid, h.id);
    bump((n) => n + 1);
  }
  const started = useRef(false);
  // The import under way, so Cancel can stop it.
  const abortRef = useRef<AbortController | null>(null);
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
      const what = `Getting your lab results and medications from ${session.server.portal}…`;
      setState({ step: "working", what });
      const ctl = new AbortController();
      abortRef.current = ctl;
      // No running counts: the hospital sends raw records (repeats, refills,
      // rows with no number), so the real numbers only show on the summary.
      // A clock shows it's still working.
      const t0 = Date.now();
      const show = () => {
        const sec = Math.round((Date.now() - t0) / 1000);
        setState({
          step: "working",
          what,
          progress: `Reading your records… ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}. Big histories can take a few minutes.`,
        });
      };
      show();
      const clock = window.setInterval(show, 1000);
      const [obs, medReqs] = await Promise.all([
        fetchLabObservations(session, { signal: ctl.signal }),
        // Medications are a bonus: if they fail, the lab results still come through.
        fetchActiveMedicationRequests(session, { signal: ctl.signal }).catch((e: Error) => e),
      ]).finally(() => window.clearInterval(clock));
      abortRef.current = null;
      const { rows, unreadable } = observationsToRows(obs);
      const review: Review = {
        range: DEFAULT_RANGE,
        rows: rows.length ? applyRange(toImportRows(rows, latest.current.existing, "epic"), DEFAULT_RANGE) : null,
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
      showList(false);
      kept = { step: "review", review };
      setState({ step: "review", review });
    } catch (e) {
      const cancelled = abortRef.current?.signal.aborted;
      abortRef.current = null;
      if (cancelled) {
        setState({ step: "idle" });
        return;
      }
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

  function connect(h: HospitalServer) {
    stopWaiting.current?.();
    pick(h);
    browsingRef = false;
    setBrowsing(false);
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

  // One Save for both: medications first (each is its own write), then the lab
  // results. The window stays open and shows what was saved.
  async function saveAll(review: Review) {
    const picked = (review.meds ?? []).filter((m) => m.include);
    const rows = review.rows ?? [];
    let results: Result[] = [];
    if (rows.some((r) => r.include)) {
      const out = toResults(rows, review.server?.name ?? "MyChart");
      if (typeof out === "string") return setSaveErr(out);
      results = out;
    }
    setSaving(true);
    setSaveErr(null);
    const failed: string[] = [];
    for (const m of picked) {
      const c = cleanMedication({ ...m.med, source: review.server?.id });
      if (!("med" in c) || !(await medications.onSave(c.med))) failed.push(m.med.name);
    }
    if (results.length) onSave(results);
    setSaving(false);
    const leftOut = rows.filter((r) => !r.include && !r.duplicate).length;
    showList(false);
    setState({
      step: "done",
      done: {
        server: review.server,
        labs: results.length,
        meds: picked.length - failed.length,
        leftOut,
        problem: failed.length ? `Couldn't add ${failed.join(", ")}. Import again to try once more.` : undefined,
      },
    });
  }

  const testMode = mode === "test";
  const hospitals = HOSPITALS.filter((h) => Boolean(h.test) === testMode);
  // A review started from the other row waits there.
  const otherReview = state.step === "review" && Boolean(state.review.server?.test) !== testMode ? state.review : null;
  const review = state.step === "review" && !browsing && !otherReview ? state.review : null;
  const waitingReview = state.step === "review" && (browsing || otherReview) ? state.review : null;
  const listing = state.step === "idle" || state.step === "error" || waitingReview !== null;
  const done = state.step === "done" ? state.done : null;

  return (
    <div className="card report-card">
      <h2>Connect hospital</h2>
      {listing && (
        <>
          {testMode ? (
            <p className="muted">
              Try nofr with a test patient from Epic or Oracle Health. These are made-up records, not real ones. Real
              hospitals are coming soon.
            </p>
          ) : (
            <p className="muted">
              Sign in to your hospital's patient portal and approve sharing. You check every lab result and medication here
              before anything is saved. nofr only reads. It never changes anything at your hospital.
            </p>
          )}
          {waitingReview && otherReview ? (
            <p className="hospital-waiting">
              Your {waitingReview.server?.name ?? "hospital"} review is waiting under Connect hospital ·{" "}
              {testMode ? "Production" : "Testing"}.
            </p>
          ) : waitingReview && (
            <p className="hospital-waiting">
              Your {waitingReview.server?.name ?? "hospital"} review isn't finished.{" "}
              <button className="link" onClick={() => showList(false)}>Finish it</button>
            </p>
          )}
          <div className="hospital-picks">
            {(Object.keys(SYSTEM_NAMES) as HospitalServer["vendor"][]).filter((v) => hospitals.some((h) => h.vendor === v)).map((vendor) => (
              <div className="hospital-group" key={vendor}>
                <p className="hospital-system">{SYSTEM_NAMES[vendor]}</p>
                {hospitals.filter((h) => h.vendor === vendor).map((h) => {
                  const last = readConnectedAt(uid, h.id);
                  const ready = Boolean(clientIdFor(h));
                  return (
                    <div key={h.id} className="hospital-card">
                      <strong className="hospital-name">
                        {h.name}
                        {h.test && <span className="test-tag">TEST</span>}
                        {last && <span className="hospital-tag">Connected</span>}
                      </strong>
                      <span className="muted small">{last ? `Last import ${whenText(last)}` : h.sub}</span>
                      {ready ? (
                        <div className="hospital-actions">
                          <button className={`btn${last ? " secondary" : ""}`} onClick={() => connect(h)}>
                            {last ? "Import again" : "Connect"}
                          </button>
                          {last && (
                            <button className="link danger" onClick={() => disconnect(h)}>
                              Disconnect
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="muted small">
                          Not set up for this site yet ({h.vendor === "oracle" ? "VITE_CERNER_CLIENT_ID" : "VITE_EPIC_CLIENT_ID"} is missing).
                        </span>
                      )}
                      {(() => {
                        const f = fromHospital(h);
                        if (!f.results.length && !f.meds.length) return null;
                        const what = [
                          f.results.length && `${f.results.length} ${f.results.length === 1 ? "result" : "results"}`,
                          f.meds.length && `${f.meds.length} ${f.meds.length === 1 ? "medication" : "medications"}`,
                        ].filter(Boolean).join(" and ");
                        return confirmDelete === h.id ? (
                          <div className="hospital-delete-confirm" role="alertdialog" aria-label={`Delete data from ${h.name}`}>
                            <p>Delete {what} from {h.name}? This can't be undone. Results from other hospitals, PDFs and hand entry stay.</p>
                            <div className="hospital-actions">
                              <button className="btn danger" disabled={deleting} onClick={() => deleteFrom(h)}>
                                {deleting ? "Deleting…" : "Delete"}
                              </button>
                              <button className="btn secondary" disabled={deleting} onClick={() => setConfirmDelete(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <button className="link danger hospital-delete" onClick={() => { setDeleteNote(null); setConfirmDelete(h.id); }}>
                            Delete results from this hospital ({what})
                          </button>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {deleteNote && <p className="hospital-waiting" role="status">{deleteNote}</p>}
          <p className="muted small">
            nofr reads lab results, medications and your name only. It never sees your portal password. Disconnect only
            clears the status here: nofr never keeps the hospital sign-in, and results you saved stay saved.
          </p>
          {state.step === "error" && <p className="muted">{state.message}</p>}
        </>
      )}
      {state.step === "working" && (
        <>
          <p className="muted">{state.what}</p>
          {state.progress !== undefined || abortRef.current ? (
            <>
              <div className="import-progress" aria-hidden="true"><span /></div>
              {state.progress && <p className="muted small" role="status">{state.progress}</p>}
            </>
          ) : null}
          {(stopWaiting.current || abortRef.current) && (
            <button
              className="btn secondary"
              onClick={() => {
                stopWaiting.current?.();
                abortRef.current?.abort();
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
        <HospitalReview
          review={review}
          setReview={(r) => {
            setSaveErr(null);
            setState({ step: "review", review: r });
          }}
          saving={saving}
          error={saveErr}
          onSave={() => void saveAll(review)}
          onBack={() => showList(true)}
        />
      )}
      {done && (
        <ImportDone
          from={done.server?.name}
          labs={done.labs}
          meds={done.meds}
          leftOut={done.leftOut}
          problem={done.problem}
          onShowResults={onShowResults}
          onAgain={() => setState({ step: "idle" })}
          againLabel="Back to hospitals"
        />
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
    const own = localStorage.getItem(CONNECTED_KEY + uid + ":" + hospitalId);
    if (own || hospitalId !== "epic-sandbox") return own;
    // The old single time counts for MyChart only if no hospital has its own time yet.
    return HOSPITALS.some((h) => localStorage.getItem(CONNECTED_KEY + uid + ":" + h.id)) ? null : any;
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
// as already saved and unticked.
function refreshKept(s: State, existing: Result[]): State {
  if (s.step !== "review" || !s.review.rows) return s;
  const saved = new Set(existing.map(resultKey));
  const rows = s.review.rows.map((r) => {
    const v = Number(r.value);
    const dup = Number.isFinite(v) && saved.has(resultKey({ markerName: r.markerName, reportDate: r.reportDate, value: v }));
    return dup ? { ...r, duplicate: true, include: false } : r;
  });
  return { step: "review", review: { ...s.review, rows } };
}

// Disconnect: forget when this hospital was last imported (nofr keeps nothing else).
export function forgetConnected(uid: string, hospitalId: string): void {
  try {
    localStorage.removeItem(CONNECTED_KEY + uid + ":" + hospitalId);
    // Before the picker, one time stood for the Epic sandbox; it also drives My Data's "Connected" tag.
    const left = HOSPITALS.some((h) => h.id !== hospitalId && localStorage.getItem(CONNECTED_KEY + uid + ":" + h.id));
    if (hospitalId === "epic-sandbox" || !left) localStorage.removeItem(CONNECTED_KEY + uid);
    if (left && hospitalId === "epic-sandbox") {
      const any = HOSPITALS.map((h) => localStorage.getItem(CONNECTED_KEY + uid + ":" + h.id)).find(Boolean);
      if (any) localStorage.setItem(CONNECTED_KEY + uid, any);
    }
  } catch {
    // Storage blocked: nothing kept to forget.
  }
}

// The clinic names a hospital's results may have been saved under (lower case):
// its name, its portal name (used before Dec 3, 2026), and "mychart" for Epic.
export function clinicNamesFor(h: HospitalServer): string[] {
  const names = [h.name, h.portal, ...(h.vendor === "epic" ? ["MyChart"] : [])];
  return [...new Set(names.map((n) => n.trim().toLowerCase()))];
}

// When any hospital on one row was last imported ("test" or "production").
export function connectedAtFor(uid: string, mode: "test" | "production"): string | null {
  return (
    HOSPITALS.filter((h) => Boolean(h.test) === (mode === "test"))
      .map((h) => readConnectedAt(uid, h.id))
      .filter((t): t is string => Boolean(t))
      .sort()
      .pop() ?? null
  );
}
