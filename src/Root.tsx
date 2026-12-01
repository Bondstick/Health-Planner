import { useEffect, useState } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import App from "./App";
import { AuthScreen, FinishProfile, MoveLocalData, takePendingProfile } from "./Account";
import { firebaseConfigured, fbAuth, missingFirebaseSettings } from "./lib/firebase";
import { loadCloudProfile, loadCloudResults, saveCloudProfile, syncCloudResults } from "./lib/cloud";
import { clearLocalData, hasSavedResults, loadResults, mergeResults, withoutSample } from "./lib/storage";
import type { Profile } from "./lib/profile";
import type { Result } from "./lib/types";
import { Logo } from "./Logo";

type Loaded = { profile: Profile | null; results: Result[]; local: Result[] };

// Results this browser saved before accounts existed. The demo sample doesn't count.
function oldLocalResults(): Result[] {
  if (!hasSavedResults()) return [];
  return withoutSample(loadResults());
}

export default function Root() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!firebaseConfigured) return;
    return onAuthStateChanged(fbAuth(), (u) => {
      setUser(u);
      setData(null);
      setLoadError(null);
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        let [profile, results] = await Promise.all([loadCloudProfile(user.uid), loadCloudResults(user.uid)]);
        // The app no longer loads demo data, so sample rows in an account are leftovers
        // moved in from an older browser copy. Remove them.
        const clean = withoutSample(results);
        if (clean.length !== results.length) {
          await syncCloudResults(user.uid, results, clean);
          results = clean;
        }
        // Just signed up: save the details from the sign-up form.
        const pending = takePendingProfile();
        if (!profile && pending) {
          await saveCloudProfile(user.uid, pending);
          profile = pending;
        }
        const local = oldLocalResults();
        if (local.length === 0) clearLocalData();
        if (!cancelled) setData({ profile, results, local });
      } catch (err) {
        console.error("Loading account data failed", err);
        if (!cancelled) setLoadError((err as { code?: string })?.code || "unknown");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, attempt]);

  if (!firebaseConfigured) {
    return (
      <Message title="Setup needed">
        Sign-in isn't configured for this site yet. These settings were missing when this version was built:
        <ul>{missingFirebaseSettings.map((n) => <li key={n}><code>{n}</code></li>)}</ul>
        Add them in Vercel for this environment (Production or Preview), then redeploy.
      </Message>
    );
  }
  if (user === undefined) return <Message title="Loading…" />;
  if (user === null) return <AuthScreen />;
  if (loadError) {
    return (
      <Message title="Couldn't load your results">
        {loadErrorText(loadError)}
        <p className="muted"><small>Error code: {loadError}</small></p>
        <div className="row">
          <button className="btn" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}>Try again</button>
          <button className="btn secondary" onClick={() => signOut(fbAuth())}>Log out</button>
        </div>
      </Message>
    );
  }
  if (!data) return <Message title="Loading your results…" />;

  if (data.local.length > 0) {
    return (
      <MoveLocalData
        count={data.local.length}
        onMove={async () => {
          const merged = mergeResults(data.results, data.local).results;
          await syncCloudResults(user.uid, data.results, merged);
          clearLocalData();
          setData({ ...data, results: merged, local: [] });
        }}
        onSkip={() => {
          clearLocalData();
          setData({ ...data, local: [] });
        }}
      />
    );
  }
  if (!data.profile) {
    return (
      <FinishProfile
        onSave={async (p) => {
          await saveCloudProfile(user.uid, p);
          setData({ ...data, profile: p });
        }}
      />
    );
  }

  return (
    <App
      key={user.uid}
      user={user}
      initialProfile={data.profile}
      initialResults={data.results}
      onSignOut={async () => {
        clearLocalData();
        await signOut(fbAuth());
      }}
    />
  );
}

// What to tell the person (or the site owner) for the Firestore errors that matter here.
function loadErrorText(code: string): string {
  switch (code) {
    case "permission-denied":
      return "The database refused access. The site owner needs to publish the Firestore security rules.";
    case "not-found":
    case "failed-precondition":
      return "The database isn't set up yet. The site owner needs to create the Firestore database.";
    case "unavailable":
      return "Can't reach the database. Check your connection and try again.";
    default:
      return "Something went wrong. Check your connection and try again.";
  }
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="app">
      <header className="top"><span className="brand"><Logo /></span></header>
      <main className="content">
        <h1>{title}</h1>
        {children && <div className="card">{children}</div>}
      </main>
    </div>
  );
}
