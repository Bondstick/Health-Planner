// Vercel serverless function. Which extra parts of the app this account can see.
// POST (signed in) -> { production: boolean }
// "production": real hospitals under "Connect hospital · Production". Only the
// emails in the REAL_HOSPITAL_EMAILS setting (comma separated, kept on the
// server so the list never ships in the app) get them; "*" turns them on for everyone.

import { requireUser } from "./_lib/guard.js";

export function allowedEmails(setting) {
  return String(setting || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function hasProduction(email, setting) {
  const list = allowedEmails(setting);
  if (list.includes("*")) return true;
  return Boolean(email) && list.includes(String(email).toLowerCase());
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  const user = await requireUser(req, res);
  if (!user) return;
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ production: hasProduction(user.email, process.env.REAL_HOSPITAL_EMAILS) });
}
