// Vercel serverless function. Reads a pasted lab report and returns either questions or a table.
// Keeps the Gemini key on the server.
// POST { text, answers: [{question, answer}], mode?: "pdf" }
// Returns { status: "needs_info", questions } or { status: "ready", reportDate, clinicName, rows, skipped }.
// Each row: { markerName, value, unit, rangeText, referenceLow, referenceHigh, flag, reportDate }.
// mode "pdf" is the fallback for PDFs the app can't read on the device: the text is longer,
// it may hold several dates, and it never asks questions (the review screen fills any gaps).

import { requireUser, takeAiCall } from "./_lib/guard.js";

const MAX_TEXT = 8000;
const MAX_PDF_TEXT = 20000;
const KNOWN_UNITS = { HbA1c: "%", "LDL cholesterol": "mg/dL", ALT: "U/L", "Vitamin D": "ng/mL" };
const KNOWN = Object.keys(KNOWN_UNITS);

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }

  const user = await requireUser(req, res);
  if (!user) return;

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "AI is not configured" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const { text, answers } = body;
  const pdf = body.mode === "pdf";
  const limit = pdf ? MAX_PDF_TEXT : MAX_TEXT;
  if (typeof text !== "string" || text.trim().length === 0 || text.length > limit) {
    return res.status(400).json({ error: `Send a report of up to ${limit} characters` });
  }
  const safeAnswers = (Array.isArray(answers) ? answers : [])
    .filter((a) => a && typeof a.question === "string" && typeof a.answer === "string")
    .slice(0, 10)
    .map((a) => ({ question: a.question.slice(0, 300), answer: a.answer.slice(0, 300) }));

  const prompt = [
    "You read a lab report for a personal health app and extract every test result.",
    `Known markers and units: HbA1c (%), LDL cholesterol (mg/dL), ALT (U/L), Vitamin D (ng/mL).`,
    "Rules:",
    "- Use only values written in the report text. Never guess, estimate or calculate a value.",
    "- Include every test that has a numeric result, not only the known markers.",
    "- When a test clearly is one of the known markers, use that exact known name. Otherwise use the test name as printed.",
    "- For each result give the unit as printed, the normal range as printed (rangeText), its low and high limits as numbers (null for a missing side, for example \"<200\" has only a high of 200), and the lab's flag such as \"High\" or \"Low\" (empty string if none).",
    "- If the report shows results from several dates, give each row its own reportDate.",
    "- Put tests whose result is not a number (for example \"Negative\") in \"skipped\".",
    pdf
      ? "- Never ask questions. If the report date or clinic name is missing, use an empty string."
      : "- A report date (YYYY-MM-DD) and a clinic or lab name are needed. If either is missing or unclear, return status \"needs_info\" with up to 3 short questions asking for it.",
    "- Never ask for a value of a marker that is not in the report text. Leave it out of rows.",
    "- Convert any date in the report to YYYY-MM-DD, for example 11/28/2026 or Nov 28, 2026 becomes 2026-11-28. Only ask for the date if no day, month or year can be read. If the year is missing, use 2026.",
    "- Never ask the user to reformat a date or a clinic name. Only ask when the information is absent.",
    "- Never ask about units. Always use the known unit for each marker, whatever the report says.",
    "- Use the user's answers below to fill in what is missing. Do not ask again for anything they have answered.",
    "- Do not interpret results, diagnose, or recommend any treatment.",
    "- Respond with JSON only, in one of these shapes:",
    "  {\"status\":\"needs_info\",\"questions\":[\"...\"]}",
    "  {\"status\":\"ready\",\"reportDate\":\"YYYY-MM-DD\",\"clinicName\":\"...\",\"rows\":[{\"markerName\":\"...\",\"value\":0,\"unit\":\"...\",\"rangeText\":\"...\",\"referenceLow\":0,\"referenceHigh\":0,\"flag\":\"\",\"reportDate\":\"YYYY-MM-DD\"}],\"skipped\":[\"...\"]}",
    "",
    "Report text:",
    text,
    "",
    "User answers so far:",
    ...(safeAnswers.length ? safeAnswers.map((a) => `Q: ${a.question} A: ${a.answer}`) : ["None yet"]),
  ].join("\n");

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!(await takeAiCall(user, res))) return;

  let upstream;
  try {
    upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { ...(/flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), maxOutputTokens: pdf ? 8000 : 4000, temperature: 0, responseMimeType: "application/json" },
      }),
    });
  } catch {
    return res.status(502).json({ error: "AI request failed" });
  }
  if (!upstream.ok) {
    return res.status(502).json({ error: "AI request failed" });
  }

  const data = await upstream.json();
  const raw = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const cut = data?.candidates?.[0]?.finishReason === "MAX_TOKENS";
    return res.status(502).json({
      error: cut ? "That report is too long to read in one go. Try pasting fewer results at a time." : "The AI reply could not be read. Try again.",
    });
  }

  if (parsed.status === "needs_info" && !pdf) {
    const questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
      .filter((q) => typeof q === "string" && q.trim())
      .slice(0, 3)
      .map((q) => q.slice(0, 200));
    if (questions.length === 0) {
      return res.status(502).json({ error: "The AI did not return a question. Try again." });
    }
    return res.status(200).json({ status: "needs_info", questions });
  }

  if (parsed.status === "ready" || (pdf && parsed.status === "needs_info")) {
    const reportDate = typeof parsed.reportDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.reportDate) ? parsed.reportDate : null;
    const clinicName = typeof parsed.clinicName === "string" ? parsed.clinicName.slice(0, 80) : null;
    const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
    const str = (s, max) => (typeof s === "string" ? s.trim().slice(0, max) : "");
    const rows = (Array.isArray(parsed.rows) ? parsed.rows : [])
      .filter((r) => r && typeof r.markerName === "string" && r.markerName.trim() && num(r.value) !== null)
      .slice(0, pdf ? 250 : 40)
      .map((r) => ({
        markerName: str(r.markerName, 80),
        value: r.value,
        // The known markers keep their app unit, as before.
        unit: KNOWN.includes(r.markerName) ? KNOWN_UNITS[r.markerName] : str(r.unit, 30),
        rangeText: str(r.rangeText, 80),
        referenceLow: num(r.referenceLow),
        referenceHigh: num(r.referenceHigh),
        flag: str(r.flag, 20),
        reportDate: typeof r.reportDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.reportDate) ? r.reportDate : null,
      }));
    const skipped = (Array.isArray(parsed.skipped) ? parsed.skipped : [])
      .filter((s) => typeof s === "string")
      .slice(0, 20)
      .map((s) => s.slice(0, 80));
    return res.status(200).json({ status: "ready", reportDate, clinicName, rows, skipped });
  }

  return res.status(502).json({ error: "The AI reply was not in the expected form. Try again." });
}
