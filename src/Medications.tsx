import { useState } from "react";
import {
  EMPTY_MEDICATION,
  MED_LIMITS,
  cleanMedication,
  isCurrent,
  medicationSummary,
  sortMedications,
  type Medication,
} from "./lib/medications";

export type MedicationsState = {
  meds: Medication[];
  status: "loading" | "ready" | "error";
  onSave: (m: Medication) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
  onRetry: () => void;
};

// The user's medication list with add, edit and remove.
export function MedicationsCard({ state }: { state: MedicationsState }) {
  const { meds, status, onSave, onRemove, onRetry } = state;
  // "new" while adding, a medication id while editing, null otherwise.
  const [editing, setEditing] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);

  const sorted = sortMedications(meds);
  const current = sorted.filter((m) => isCurrent(m));
  const past = sorted.filter((m) => !isCurrent(m));

  function row(m: Medication) {
    if (editing === m.id) {
      return (
        <MedicationForm
          key={m.id}
          initial={m}
          onSave={onSave}
          onRemove={() => onRemove(m.id)}
          onDone={() => setEditing(null)}
        />
      );
    }
    return (
      <div className="med-row" key={m.id}>
        <div className="med-text">
          <strong>{m.name}</strong>
          {medicationSummary(m) && <span className="muted">{medicationSummary(m)}</span>}
          {m.notes && <span className="muted small">{m.notes}</span>}
        </div>
        <button className="link no-print" onClick={() => setEditing(m.id)} disabled={editing !== null} aria-label={`Edit ${m.name}`}>
          Edit
        </button>
      </div>
    );
  }

  return (
    <div className="card meds-card">
      <h2>Medications</h2>
      {status === "loading" && <p className="muted">Loading your medications…</p>}
      {status === "error" && (
        <>
          <p className="muted">Couldn't load your medications.</p>
          <button className="btn secondary" onClick={onRetry}>Try again</button>
        </>
      )}
      {status === "ready" && (
        <>
          {current.length === 0 && editing !== "new" && (
            <p className="muted">{past.length ? "No current medications." : "No medications added yet."}</p>
          )}
          {current.map(row)}
          {editing === "new" ? (
            <MedicationForm initial={EMPTY_MEDICATION} onSave={onSave} onDone={() => setEditing(null)} />
          ) : (
            <button className="btn secondary no-print add-med" onClick={() => setEditing("new")} disabled={editing !== null}>
              Add medication
            </button>
          )}
          {past.length > 0 && (
            <div className="past-meds">
              <button className="link no-print" onClick={() => setShowPast(!showPast)}>
                {showPast ? "Hide" : "Show"} past medications ({past.length})
              </button>
              {showPast && past.map(row)}
            </div>
          )}
        </>
      )}
      <p className="muted small">Reference only. Check changes with your pharmacist or doctor.</p>
    </div>
  );
}

function MedicationForm({
  initial,
  onSave,
  onRemove,
  onDone,
}: {
  initial: Medication;
  onSave: (m: Medication) => Promise<boolean>;
  onRemove?: () => Promise<boolean>;
  onDone: () => void;
}) {
  const [m, setM] = useState<Medication>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const set = (k: keyof Medication) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setM({ ...m, [k]: e.target.value });
  // Typing clears an old error so it never sits next to fixed input.
  const edit = (k: keyof Medication) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setError(null);
    set(k)(e);
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const checked = cleanMedication(m);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    setBusy(true);
    setError(null);
    if (await onSave(checked.med)) onDone();
    else {
      setError("Couldn't save. Check your connection and try again.");
      setBusy(false);
    }
  }

  async function remove() {
    if (!onRemove) return;
    setBusy(true);
    setError(null);
    if (await onRemove()) onDone();
    else {
      setError("Couldn't remove. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form className="med-form" onSubmit={save}>
      <label>Name
        <input value={m.name} maxLength={MED_LIMITS.name} onChange={edit("name")} placeholder="e.g. Atorvastatin" autoFocus />
      </label>
      <div className="med-form-pair">
        <label>Dose
          <input value={m.dose} maxLength={MED_LIMITS.dose} onChange={edit("dose")} placeholder="e.g. 10 mg" />
        </label>
        <label>How often
          <input value={m.frequency} maxLength={MED_LIMITS.frequency} onChange={edit("frequency")} placeholder="e.g. once a day" />
        </label>
      </div>
      <div className="med-form-pair">
        <label>Start date
          <input type="date" value={m.startDate} onChange={edit("startDate")} />
        </label>
        <label>Stop date <span className="muted">(if stopped)</span>
          <input type="date" value={m.stopDate} onChange={edit("stopDate")} />
        </label>
      </div>
      <label>What it's for
        <input value={m.reason} maxLength={MED_LIMITS.reason} onChange={edit("reason")} placeholder="e.g. cholesterol" />
      </label>
      <label>Notes
        <textarea value={m.notes} maxLength={MED_LIMITS.notes} onChange={edit("notes")} rows={2} />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!confirmRemove ? (
        <div className="row">
          <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
          <button className="btn secondary" type="button" disabled={busy} onClick={onDone}>Cancel</button>
        </div>
      ) : (
        <div className="row">
          <button className="btn danger" type="button" disabled={busy} onClick={remove}>{busy ? "Removing…" : "Yes, remove"}</button>
          <button className="btn secondary" type="button" disabled={busy} onClick={() => setConfirmRemove(false)}>Keep it</button>
        </div>
      )}
      {onRemove && !confirmRemove && (
        <button className="link danger-link" type="button" disabled={busy} onClick={() => setConfirmRemove(true)}>
          Remove this medication
        </button>
      )}
    </form>
  );
}
