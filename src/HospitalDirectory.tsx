import { useEffect, useMemo, useState } from "react";
import { MU_HEALTH_CARE, type HospitalServer } from "./lib/epic";
import {
  US_STATES,
  loadDirectory,
  nearby,
  readNearState,
  saveNearState,
  searchDirectory,
  type DirectoryEntry,
} from "./lib/hospitalDirectory";

// Real hospitals that can connect today. Everyone else in Oracle Health's list
// shows as "Coming soon" until it's switched on here.
const AVAILABLE: HospitalServer[] = [MU_HEALTH_CARE];
const MU_TENANT = MU_HEALTH_CARE.fhirBase.split("/").pop();

// "Connect hospital · Production": MU Health Care up top, then every hospital and
// clinic in Oracle Health's public list, searchable, with nearby ones first.
export function HospitalDirectory({ card }: { card: (h: HospitalServer, featured?: boolean) => JSX.Element }) {
  const [list, setList] = useState<DirectoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [state, setStateCode] = useState(() => readNearState() || "MO");
  useEffect(() => {
    loadDirectory().then(setList, () => setFailed(true));
  }, []);

  const shown = useMemo(() => {
    if (!list) return [];
    const rows = query.trim() ? searchDirectory(list, query) : nearby(list, state, 40);
    return rows.filter((e) => e.id !== MU_TENANT);
  }, [list, query, state]);
  const muMatches = !query.trim() || (list ? searchDirectory(list, query).some((e) => e.id === MU_TENANT) : true);
  const stateName = US_STATES.find(([c]) => c === state)?.[1] ?? state;

  return (
    <div className="dir">
      {muMatches && (
        <>
          <p className="hr-k">Available now</p>
          {AVAILABLE.map((h) => card(h, true))}
        </>
      )}

      <p className="hr-k">Find your hospital or clinic</p>
      <div className="dir-search">
        <span aria-hidden="true">🔍</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={list ? `Search ${list.length.toLocaleString()} hospitals and clinics` : "Search hospitals and clinics"}
          aria-label="Search hospital, clinic or city"
        />
      </div>

      {!query.trim() && (
        <label className="dir-near">
          Near
          <select
            value={state}
            onChange={(e) => {
              setStateCode(e.target.value);
              saveNearState(e.target.value);
            }}
          >
            {US_STATES.map(([c, n]) => (
              <option key={c} value={c}>{n}</option>
            ))}
          </select>
        </label>
      )}

      {failed ? (
        <p className="muted small">Couldn't load the hospital list. Check your connection and open this again.</p>
      ) : !list ? (
        <p className="muted small">Loading hospitals…</p>
      ) : shown.length === 0 ? (
        <p className="muted small">
          {query.trim() ? `No Oracle Health hospital or clinic matches "${query.trim()}".` : `No other hospitals in ${stateName} yet.`}
        </p>
      ) : (
        <div className="dir-list" role="list">
          {shown.map((e) => (
            <div className="dir-row" role="listitem" key={e.id}>
              <span className="dir-logo" aria-hidden="true">{initials(e.name)}</span>
              <span className="dir-text">
                <b>{e.name}</b>
                <span>{[e.city, e.state].filter(Boolean).join(", ")}</span>
              </span>
              <span className="dir-soon">Coming soon</span>
            </div>
          ))}
        </div>
      )}
      {list && query.trim() && shown.length === 30 && <p className="muted small">Showing the first 30. Type more to narrow it down.</p>}

      <p className="dir-note">
        <b>More hospital systems coming soon</b>, including MyChart (Epic) hospitals like BJC, Mercy and SSM Health. Can't find
        yours? Import a PDF or paste your report instead.
      </p>
    </div>
  );
}

export function initials(name: string): string {
  const words = name.replace(/^the\s+/i, "").split(/[\s\-/&,.]+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(of|and|for|at|the|llc|inc|pc|md)$/i.test(w));
  return (words.slice(0, 2).map((w) => w[0]).join("") || name.slice(0, 2)).toUpperCase();
}
