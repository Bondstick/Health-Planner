import { useEffect, useRef, useState } from "react";
import { ImportReview } from "./ImportReview";
import {
  EPIC_SANDBOX,
  epicClientId,
  fetchLabObservations,
  finishEpicSignIn,
  hasEpicReturn,
  observationsToRows,
  startEpicSignIn,
} from "./lib/epic";
import { toImportRows, type ImportRow } from "./lib/importRows";
import type { Result } from "./lib/types";

type State =
  | { step: "idle" }
  | { step: "working"; what: string }
  | { step: "review"; rows: ImportRow[]; note?: string }
  | { step: "error"; message: string };

// Connect MyChart (Epic). Sign in there, approve sharing, then check the lab
// results in the same review table as a PDF import before anything is saved.
export function EpicImport({ existing, onSave }: { existing: Result[]; onSave: (rows: Result[]) => void }) {
  const [state, setState] = useState<State>(() =>
    hasEpicReturn() ? { step: "working", what: "Finishing MyChart sign-in…" } : { step: "idle" },
  );
  const started = useRef(false);

  useEffect(() => {
    if (!hasEpicReturn() || started.current) return;
    started.current = true;
    (async () => {
      try {
        const session = await finishEpicSignIn();
        setState({ step: "working", what: "Getting your lab results from MyChart…" });
        const obs = await fetchLabObservations(session);
        const { rows, unreadable } = observationsToRows(obs);
        if (rows.length === 0) {
          setState({ step: "error", message: "MyChart didn't share any lab results with a number." });
          return;
        }
        const note = unreadable.length
          ? `Not added (no number): ${unreadable.slice(0, 5).join(", ")}${unreadable.length > 5 ? "…" : ""}`
          : undefined;
        setState({ step: "review", rows: toImportRows(rows, existing, "epic"), note });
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

  return (
    <div className="card report-card">
      <h2>Connect MyChart</h2>
      {(state.step === "idle" || state.step === "error") && (
        <>
          <p className="muted">
            Sign in to MyChart and approve sharing. Your lab results come straight from your health system, and you check them
            here before anything is saved. Health Planner only reads. It never changes anything in MyChart.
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
      {state.step === "review" && (
        <ImportReview
          rows={state.rows}
          setRows={(rows) => setState({ ...state, rows })}
          initialClinic="MyChart"
          note={state.note}
          onSave={(rows) => { onSave(rows); setState({ step: "idle" }); }}
          onCancel={() => setState({ step: "idle" })}
        />
      )}
    </div>
  );
}
