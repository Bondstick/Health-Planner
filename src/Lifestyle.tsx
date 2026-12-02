import { useState } from "react";
import {
  EMPTY_HABITS,
  HABIT_LIMITS,
  SMOKING_OPTIONS,
  cleanHabits,
  habitLines,
  habitsToForm,
  latestSnapshot,
  sameHabits,
  type HabitSnapshot,
  type Habits,
  type HabitsForm,
  type Smoking,
} from "./lib/lifestyle";
import { friendlyDate } from "./lib/dates";

export type HabitsState = {
  snapshots: HabitSnapshot[];
  status: "loading" | "ready" | "error";
  onSave: (h: Habits) => Promise<boolean>;
  onRetry: () => void;
};

// The user's current habits. Read-only shows the latest snapshot; otherwise it's a short form.
export function LifestyleCard({ state, readOnly = false }: { state: HabitsState; readOnly?: boolean }) {
  const { snapshots, status, onRetry } = state;
  const latest = latestSnapshot(snapshots);

  return (
    <div className="card habits-card">
      <h2>Current habits</h2>
      {status === "loading" && <p className="muted">Loading your habits…</p>}
      {status === "error" && (
        <>
          <p className="muted">Couldn't load your habits.</p>
          <button className="btn secondary" onClick={onRetry}>Try again</button>
        </>
      )}
      {status === "ready" &&
        (readOnly ? (
          latest ? (
            <>
              <ul className="habit-list">{habitLines(latest).map((l) => <li key={l}>{l}</li>)}</ul>
              <p className="muted small">Updated {friendlyDate(latest.date)}</p>
            </>
          ) : (
            <p className="muted">No habits added yet.</p>
          )
        ) : (
          <HabitsFormView latest={latest} count={snapshots.length} onSave={state.onSave} />
        ))}
    </div>
  );
}

function HabitsFormView({
  latest,
  count,
  onSave,
}: {
  latest: HabitSnapshot | null;
  count: number;
  onSave: (h: Habits) => Promise<boolean>;
}) {
  const [f, setF] = useState<HabitsForm>(habitsToForm(latest ?? EMPTY_HABITS));
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof HabitsForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setError(null);
    setInfo(null);
    setF({ ...f, [k]: e.target.value as Smoking });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const checked = cleanHabits(f);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    if (latest && sameHabits(latest, checked.habits)) {
      setInfo("Nothing changed since your last update.");
      return;
    }
    setBusy(true);
    setError(null);
    if (await onSave(checked.habits)) setInfo("Saved. Your trend charts will mark what changed.");
    else setError("Couldn't save. Check your connection and try again.");
    setBusy(false);
  }

  return (
    <form className="med-form habits-form" onSubmit={save}>
      <p className="muted small">
        Update this when a habit changes. Each update is kept with its date so your charts can show what changed around each lab result.
      </p>
      <div className="med-form-pair">
        <label>Exercise <span className="muted">(min a week)</span>
          <input inputMode="numeric" value={f.exerciseMinutes} onChange={set("exerciseMinutes")} placeholder="e.g. 150" />
        </label>
        <label>Sleep <span className="muted">(hours a night)</span>
          <input inputMode="decimal" value={f.sleepHours} onChange={set("sleepHours")} placeholder="e.g. 7" />
        </label>
      </div>
      <div className="med-form-pair">
        <label>Smoking
          <select value={f.smoking} onChange={set("smoking")}>
            {SMOKING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label>Alcohol <span className="muted">(drinks a week)</span>
          <input inputMode="numeric" value={f.alcoholPerWeek} onChange={set("alcoholPerWeek")} placeholder="e.g. 3" />
        </label>
      </div>
      <label>Diet note
        <textarea value={f.diet} maxLength={HABIT_LIMITS.diet} onChange={set("diet")} rows={2} placeholder="e.g. Mostly vegetarian, cut back on sugar" />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {info && <p className="muted" role="status">{info}</p>}
      <button className="btn full" type="submit" disabled={busy}>{busy ? "Saving…" : "Save habits"}</button>
      {latest && (
        <p className="muted small">
          Last updated {friendlyDate(latest.date)}{count > 1 ? ` · ${count} updates saved` : ""}
        </p>
      )}
    </form>
  );
}
