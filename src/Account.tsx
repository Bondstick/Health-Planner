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

  const title = mode === "login" ? "Welcome back" : mode === "signup" ? "Create your account" : "Reset your password";
  return (
    <div className="app auth-page">
      <div className="auth-hero">
        <img src="/logo-wordmark-white.svg" alt="nofr" className="auth-logo" />
        <h1 className="auth-headline">Your labs.<br /><em>No for real.</em></h1>
        <p className="auth-tagline">Every clinic, one timeline. See five years of your numbers and know what to ask your doctor.</p>
        <p className="auth-works"><span aria-hidden="true" />Works with MyChart and Oracle Health</p>
        {mode === "login" && <TrendPreview />}
        <Showcase />
      </div>
      <main className="auth-sheet">
        <h2>{title}</h2>
        {mode === "signup" && <p className="muted auth-sub">Your results are saved to your account, so they're on every device you log in from.</p>}
        {mode === "reset" && <p className="muted auth-sub">We'll email you a link to set a new password.</p>}
        <form onSubmit={submit} noValidate>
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
          <button className="btn full auth-cta" type="submit" disabled={busy}>
            {busy ? "Please wait…" : mode === "login" ? "Log in" : mode === "signup" ? "Create account" : "Send reset link"}
          </button>
        </form>
        <div className="auth-alt">
          {mode === "login" ? (
            <>
              <span>New here? <button className="link" onClick={() => switchTo("signup")}>Create account</button></span>
              <button className="link" onClick={() => switchTo("reset")}>Forgot password?</button>
            </>
          ) : (
            <span>Have an account? <button className="link" onClick={() => switchTo("login")}>Log in</button></span>
          )}
        </div>
        <p className="auth-fine">We keep your results, never your PDFs.<br />Not medical advice. Check results with your doctor.<br /><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
      </main>
      <div className="auth-desk-notes" aria-hidden="true">
        <span>🔒 Names and birth dates never go to AI</span>
      </div>
      <ul className="auth-chips" aria-label="What nofr does">
        {["Connect your hospital", "PDF import", "Smart paste ✦", "Five-year trends", "Coach me ✦", "Doctor visit brief", "Vitals and wearables"].map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </div>
  );
}

// Desktop only (hidden under 1024px by CSS): decorative sample cards showing what the app does.
function Showcase() {
  return (
    <div className="auth-stage" aria-hidden="true">
      <div className="auth-glass sc-chart">
        <div className="auth-preview-top"><span>HbA1c · 5 years</span><span className="auth-pill">In range</span></div>
        <div className="sc-big">5.6 <small>%</small></div>
        <svg viewBox="0 0 390 120" width="100%" height="120">
          <g stroke="rgba(255,255,255,.08)"><line x1="0" y1="20" x2="390" y2="20" /><line x1="0" y1="55" x2="390" y2="55" /><line x1="0" y1="90" x2="390" y2="90" /></g>
          <rect x="0" y="34" width="390" height="56" rx="6" fill="rgba(54,194,138,.13)" />
          <polyline points="10,48 90,62 170,40 250,74 330,66 376,58" fill="none" stroke="#7fb4f5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <g fill="#fff"><circle cx="10" cy="48" r="4" /><circle cx="90" cy="62" r="4" /><circle cx="170" cy="40" r="4" /><circle cx="250" cy="74" r="4" /><circle cx="330" cy="66" r="4" /></g>
          <circle cx="376" cy="58" r="7" fill="#36c28a" stroke="#fff" strokeWidth="2.5" />
          <g fill="#8ea6c2" fontSize="11"><text x="0" y="114">2021</text><text x="356" y="114">2026</text></g>
        </svg>
      </div>
      <div className="auth-glass sc-watch">
        <div className="auth-preview-top"><span>LDL cholesterol</span><span className="auth-pill warn">Near limit</span></div>
        <div className="sc-big">128 <small>mg/dL</small></div>
        <div className="sc-note">↑ rising since 2022</div>
      </div>
      <div className="auth-glass sc-coach">
        <h4>✦ Your coach brief</h4>
        <div className="sc-row"><i style={{ background: "#36c28a" }} /><div><b style={{ color: "#1f8a5e" }}>Going well</b>HbA1c has stayed in range for five years.</div></div>
        <div className="sc-row"><i style={{ background: "#e0a92e" }} /><div><b style={{ color: "#a77a12" }}>Watch</b>LDL is creeping toward the limit.</div></div>
        <div className="sc-row"><i style={{ background: "#1d5fb8" }} /><div><b style={{ color: "#1d5fb8" }}>Try this week</b>Three 30-minute walks after dinner.</div></div>
      </div>
      <div className="auth-glass sc-brief">
        <div className="auth-preview-top"><span>Doctor visit brief</span><strong>3 questions</strong></div>
        <p>"My LDL went from 104 to 128 since 2022. Should we recheck in 6 months?"</p>
      </div>
    </div>
  );
}

// Decorative sample chart on the login screen: what a five-year trend looks like in the app.
function TrendPreview() {
  return (
    <div className="auth-preview" aria-hidden="true">
      <div className="auth-preview-top">
        <span>HbA1c · 5 years</span>
        <span className="auth-pill">In range</span>
      </div>
      <div className="auth-preview-value">5.6 <small>%</small></div>
      <svg viewBox="0 0 300 70" width="100%" height="64">
        <rect x="0" y="22" width="300" height="34" rx="6" fill="rgba(54,194,138,.13)" />
        <polyline points="8,30 72,38 136,26 200,44 262,40" fill="none" stroke="#7fb4f5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <g fill="#fff"><circle cx="8" cy="30" r="3.5" /><circle cx="72" cy="38" r="3.5" /><circle cx="136" cy="26" r="3.5" /><circle cx="200" cy="44" r="3.5" /></g>
        <circle cx="262" cy="40" r="6" fill="#36c28a" stroke="#fff" strokeWidth="2.5" />
        <g fill="#8ea6c2" fontSize="10"><text x="0" y="69">2021</text><text x="250" y="69">2026</text></g>
      </svg>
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
