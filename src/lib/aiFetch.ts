import { fbAuth, firebaseConfigured } from "./firebase";

// Calls one of the app's AI functions (/api/...) with the signed-in user's
// Firebase token, which the server checks before it calls Gemini.
export async function aiFetch(path: string, body: unknown): Promise<Response> {
  const user = firebaseConfigured ? fbAuth().currentUser : null;
  const token = user ? await user.getIdToken() : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
}
