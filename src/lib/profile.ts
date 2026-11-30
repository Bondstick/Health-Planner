// The user's profile, entered at sign-up and kept in their account.
export type Profile = {
  name: string;
  dob: string; // YYYY-MM-DD
  gender: string;
};

export const EMPTY_PROFILE: Profile = { name: "", dob: "", gender: "" };

// Age in whole years on the given day, or null when the date of birth is missing or invalid.
export function ageFromDob(dob: string, today: Date = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < mo || (today.getMonth() + 1 === mo && today.getDate() < d)) age--;
  return age >= 0 && age < 150 ? age : null;
}

// "Krishna, 34, Male" for the top bar.
export function profileLabel(p: Profile, today?: Date): string {
  const age = ageFromDob(p.dob, today);
  return [p.name, age === null ? "" : String(age), p.gender].filter(Boolean).join(", ");
}

export const GENDERS = ["Female", "Male", "Non-binary", "Prefer not to say"];
