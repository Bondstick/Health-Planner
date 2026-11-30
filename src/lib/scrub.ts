// Takes personal details out of report text before it goes to the AI service:
// the person's name, date of birth, age, sex, address, phone, email and any
// patient, account or specimen numbers. Results, units, ranges and test dates stay.
//
// Text from a PDF puts two or more spaces between pieces that sit side by side
// on the page, so each line is handled piece by piece.

const LABEL = String.raw`(?:date of birth|birth ?date|dob|age|sex|gender|patient(?: name| id| number)?|alternate patient id|name|mrn|medical record(?: number| no\.?)?|account(?: number| no\.?| #)?|specimen(?: id| number)?|control(?: id| number)?|alternate control number|accession(?: number| no\.?)?|phone|tel(?:ephone)?|mobile|fax|e-?mail|address|ssn|social security(?: number)?|npi|physician id|member id|subscriber id|insurance|policy(?: number)?|group(?: number)?|ordering physician)`;
const LABEL_START = new RegExp(`^${LABEL}\\s*[:#]`, "i");
const LABEL_ONLY = new RegExp(`^${LABEL}\\s*[:#]?\\s*$`, "i");
const LABEL_INLINE = new RegExp(`\\b${LABEL}\\s*[:#]\\s*\\S+(?:\\s\\S+)?`, "gi");
const PHONE = /\(?\b\d{3}\)?[-. ]?\d{3}[-.]\d{4}\b/g;
const EMAIL = /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g;
const STREET = /^\d+\s+[A-Za-z0-9 .'-]*\b(?:dr|drive|st|street|ave|avenue|rd|road|ln|lane|ct|court|blvd|boulevard|way|pl|place|ste|suite|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail)\b/i;
const STATE_ZIP = /\b[A-Z]{2},?\s+\d{5}(?:-\d{4})?\b/;
const ZIP_ONLY = /^\d{5}(?:-\d{4})?$/;
// Long run of letters and digits with at least one digit and no spaces: an ID, never a result.
const ID_TOKEN = /^(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{8,}$/;

function nameTokens(name: string): string[] {
  return name.split(/[\s,]+/).map((t) => t.trim()).filter((t) => t.length >= 2);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function scrubText(text: string, personName = ""): string {
  const tokens = nameTokens(personName);
  const nameRe = tokens.length ? new RegExp(`\\b(?:${tokens.map(escape).join("|")})\\b`, "gi") : null;
  const out: string[] = [];
  let dropNext = false; // a label at the end of one line whose value is on the next
  for (const line of text.split("\n")) {
    const kept: string[] = [];
    let skipValue = false;
    for (const raw of line.split(/\s{2,}|\t/)) {
      let seg = raw.trim();
      if (!seg) continue;
      if (dropNext) {
        dropNext = false;
        if (!LABEL_START.test(seg)) continue;
      }
      if (skipValue) {
        skipValue = false;
        if (!LABEL_START.test(seg)) continue;
      }
      if (LABEL_ONLY.test(seg)) {
        skipValue = true;
        continue;
      }
      if (LABEL_START.test(seg) || STREET.test(seg) || STATE_ZIP.test(seg) || ZIP_ONLY.test(seg) || ID_TOKEN.test(seg)) continue;
      seg = seg.replace(LABEL_INLINE, "").replace(PHONE, "").replace(EMAIL, "");
      if (nameRe) seg = seg.replace(nameRe, "[name]");
      seg = seg.replace(/(\[name\][\s,]*)+/g, "[name] ").trim();
      if (seg && !/^[\s,.:;-]*$/.test(seg)) kept.push(seg);
    }
    if (skipValue) dropNext = true;
    if (kept.length) out.push(kept.join("  "));
  }
  return out.join("\n");
}
