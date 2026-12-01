import { useState } from "react";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from "firebase/auth";
import { fbAuth } from "./lib/firebase";
import { EMPTY_PROFILE, GENDERS, type Profile } from "./lib/profile";
import { Logo } from "./Logo";

type Mode = "login" | "signup" | "reset";

// Plain-language messages for the Firebase errors people actually hit.
export function authErrorText(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "That email and password don't match. Try again or reset your password.";
    case "auth/email-already-in-use":
      return "There's already an account with that email. Log in instead.";
    case "auth/invalid-email":
      return "That email address doesn't look right.";
    case "auth/weak-password":
      return "Use a password of at least 8 characters.";
    case "auth/too-many-requests":
      return "Too many tries. Wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "Can't reach the server. Check your connection.";
    case "auth/requires-recent-login":
      return "For safety, log out and log in again, then try once more.";
    default:
      return "Something went wrong. Please try again.";
  }
}

const today = () => new Date().toISOString().slice(0, 10);

export function ProfileFields({ value, onChange }: { value: Profile; onChange: (p: Profile) => void }) {
  return (
    <>
      <label>Name
        <input value={value.name} maxLength={100} autoComplete="name" onChange={(e) => onChange({ ...value, name: e.target.value })} required />
      </label>
      <label>Date of birth
        <input type="date" value={value.dob} min="1900-01-01" max={today()} autoComplete="bday" onChange={(e) => onChange({ ...value, dob: e.target.value })} required />
      </label>
      <label>Gender
        <select value={value.gender} onChange={(e) => onChange({ ...value, gender: e.target.value })}>
          <option value="">Not set</option>
          {GENDERS.map((g) => <option key={g}>{g}</option>)}
        </select>
      </label>
    </>
  );
}

// The sign-up form's details, saved to the new account once it exists (see Root).
let pendingProfile: Profile | null = null;
export function takePendingProfile(): Profile | null {
  const p = pendingProfile;
  pendingProfile = null;
  return p;
}

export function cleanProfile(p: Profile): Profile {
  return { name: p.name.trim(), dob: p.dob, gender: p.gender };
}

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  function switchTo(m: Mode) {
    setMode(m);
    setError(null);
    setInfo(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (mode === "signup") {
      if (!profile.name.trim()) return setError("Please enter your name.");
      if (!profile.dob) return setError("Please enter your date of birth.");
      if (password.length < 8) return setError("Use a password of at least 8 characters.");
    }
    setBusy(true);
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(fbAuth(), email.trim(), password);
      } else if (mode === "signup") {
        pendingProfile = cleanProfile(profile);
        await createUserWithEmailAndPassword(fbAuth(), email.trim(), password);
      } else {
        await sendPasswordResetEmail(fbAuth(), email.trim());
        setInfo("If there's an account for that email, a reset link is on its way.");
      }
    } catch (err) {
      if (mode === "signup") pendingProfile = null;
      setError(authErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app auth-page">
      <header className="top">
        <span className="brand"><Logo /></span>
      </header>
      <main className="content">
        <h1>{mode === "login" ? "Log in" : mode === "signup" ? "Create your account" : "Reset your password"}</h1>
        <p className="muted">
          {mode === "signup"
            ? "Your lab results are saved to your account, so they're on every device you log in from."
            : mode === "login"
              ? "Your lab results from every clinic, in one place."
              : "We'll email you a link to set a new password."}
        </p>
        <form className="card" onSubmit={submit} noValidate>
          {mode === "signup" && <ProfileFields value={profile} onChange={setProfile} />}
          <label>Email
            <input type="email" value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} required />
          </label>
          {mode !== "reset" && (
            <label>Password
              <input
                type="password"
                value={password}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {mode === "signup" && <small>At least 8 characters.</small>}
            </label>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          {info && <p className="form-info" role="status">{info}</p>}
          <button className="btn full" type="submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Log in" : mode === "signup" ? "Create account" : "Send reset link"}
          </button>
        </form>
        <div className="auth-links">
          {mode !== "login" && <button className="link" onClick={() => switchTo("login")}>I have an account. Log in</button>}
          {mode !== "signup" && <button className="link" onClick={() => switchTo("signup")}>New here? Create an account</button>}
          {mode === "login" && <button className="link" onClick={() => switchTo("reset")}>Forgot password?</button>}
        </div>
        <p className="disclaimer">Not medical advice. Check results with your doctor.</p>
      </main>
    </div>
  );
}

// Shown once after login when this browser still holds results from before accounts existed.
export function MoveLocalData({ count, onMove, onSkip }: { count: number; onMove: () => Promise<void>; onSkip: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="app">
      <header className="top"><span className="brand"><Logo /></span></header>
      <main className="content">
        <h1>Move your saved results?</h1>
        <div className="card">
          <p>This browser has {count} {count === 1 ? "result" : "results"} saved from before you had an account.</p>
          <p className="muted">Move them into your account to see them on every device. Either way, they're removed from this browser.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="row">
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await onMove();
                } catch {
                  setError("Couldn't move them. Check your connection and try again.");
                  setBusy(false);
                }
              }}
            >
              {busy ? "Moving…" : "Move to my account"}
            </button>
            <button className="btn secondary" disabled={busy} onClick={onSkip}>Don't move</button>
          </div>
        </div>
      </main>
    </div>
  );
}

// Shown when an account has no profile yet (for example if saving it failed at sign-up).
export function FinishProfile({ onSave }: { onSave: (p: Profile) => Promise<void> }) {
  const [p, setP] = useState<Profile>(EMPTY_PROFILE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="app">
      <header className="top"><span className="brand"><Logo /></span></header>
      <main className="content">
        <h1>About you</h1>
        <form
          className="card"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            if (!p.name.trim() || !p.dob) return setError("Please enter your name and date of birth.");
            setBusy(true);
            setError(null);
            try {
              await onSave(cleanProfile(p));
            } catch {
              setError("Couldn't save. Check your connection and try again.");
              setBusy(false);
            }
          }}
        >
          <ProfileFields value={p} onChange={setP} />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn full" type="submit" disabled={busy}>{busy ? "Saving…" : "Continue"}</button>
        </form>
      </main>
    </div>
  );
}
