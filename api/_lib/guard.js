// Shared checks for the AI functions: the caller must be signed in, and each
// person gets a limited number of AI calls per day so nobody can run up the
// Gemini bill. No new secrets: the Firebase sign-in token is checked against
// Google's public keys, and the daily count is saved in Firestore as that user.

import { createRemoteJWKSet, jwtVerify } from "jose";

export const DAILY_AI_LIMIT = 50;

const GOOGLE_KEYS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

function projectId() {
  return process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "";
}

export function bearerToken(req) {
  const h = req.headers?.authorization || req.headers?.Authorization || "";
  const m = /^Bearer\s+(\S+)$/i.exec(Array.isArray(h) ? h[0] : h);
  return m ? m[1] : null;
}

// Returns { uid, token } for a valid Firebase sign-in, or sends 401 and returns null.
export async function requireUser(req, res) {
  const token = bearerToken(req);
  const project = projectId();
  if (!token || !project) {
    res.status(401).json({ error: "Please sign in to use AI features" });
    return null;
  }
  try {
    const { payload } = await jwtVerify(token, GOOGLE_KEYS, {
      issuer: `https://securetoken.google.com/${project}`,
      audience: project,
      algorithms: ["RS256"],
    });
    if (typeof payload.sub !== "string" || !payload.sub) throw new Error("no user");
    return { uid: payload.sub, token, email: typeof payload.email === "string" ? payload.email.toLowerCase() : "" };
  } catch {
    res.status(401).json({ error: "Please sign in again to use AI features" });
    return null;
  }
}

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

// Adds one to today's count for this user. Sends 429 (over the limit) or 503
// (count could not be saved) and returns false; returns true if the call may go ahead.
export async function takeAiCall(user, res) {
  const project = projectId();
  const db = `projects/${project}/databases/(default)/documents`;
  let count = NaN;
  try {
    const r = await fetch(`https://firestore.googleapis.com/v1/${db}:commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({
        writes: [
          {
            transform: {
              document: `${db}/users/${user.uid}/aiUsage/${todayUtc()}`,
              fieldTransforms: [{ fieldPath: "count", increment: { integerValue: "1" } }],
            },
          },
        ],
      }),
    });
    if (r.ok) {
      const data = await r.json();
      count = Number(data?.writeResults?.[0]?.transformResults?.[0]?.integerValue);
    }
  } catch {
    // Falls through to the 503 below.
  }
  if (!Number.isFinite(count)) {
    res.status(503).json({ error: "Could not check your daily AI limit. Please try again." });
    return false;
  }
  if (count > DAILY_AI_LIMIT) {
    res.status(429).json({ error: `You've used today's ${DAILY_AI_LIMIT} AI requests. Try again tomorrow.` });
    return false;
  }
  return true;
}
