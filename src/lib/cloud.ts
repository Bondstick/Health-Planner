// Saves each user's profile and parsed lab results in Firestore:
//   users/{uid}               profile (name, date of birth, gender)
//   users/{uid}/results/{id}  one document per result
//   users/{uid}/medications/{id}  one document per medication the user added
//   users/{uid}/lifestyle/{date}  one snapshot of the user's habits per day they were saved
//   users/{uid}/wearables/{date}  one daily summary from Health Connect (Android) or Apple Health (iPhone)
//   users/{uid}/vitals/{id}       one blood pressure, weight or resting heart rate reading the user typed in
// Only parsed results are stored, never the PDF files.
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { fbDb } from "./firebase";
import type { HabitSnapshot, Habits, Smoking } from "./lifestyle";
import type { Medication } from "./medications";
import { WEARABLE_FIELDS, type WearableDay } from "./wearables";
import { EMPTY_PROFILE, type Profile } from "./profile";
import type { VitalReading, VitalType } from "./vitals";
import { resultKey } from "./storage";
import type { Result } from "./types";

// Document id for a result: the same marker, date and value always map to the same id,
// so saving a result twice never makes a duplicate. "/" is not allowed in ids, so encode.
export function resultDocId(r: Pick<Result, "markerName" | "reportDate" | "value">): string {
  return encodeURIComponent(resultKey(r));
}

export async function loadCloudProfile(uid: string): Promise<Profile | null> {
  const snap = await getDoc(doc(fbDb(), "users", uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  return { ...EMPTY_PROFILE, name: d.name ?? "", dob: d.dob ?? "", gender: d.gender ?? "" };
}

export async function saveCloudProfile(uid: string, p: Profile): Promise<void> {
  await setDoc(
    doc(fbDb(), "users", uid),
    { name: p.name, dob: p.dob, gender: p.gender, updatedAt: serverTimestamp() },
    { merge: true },
  );
}

export async function loadCloudResults(uid: string): Promise<Result[]> {
  const snap = await getDocs(collection(fbDb(), "users", uid, "results"));
  return snap.docs.map((d) => {
    const r = d.data();
    const out: Result = {
      reportDate: r.reportDate,
      clinicName: r.clinicName ?? "",
      markerName: r.markerName,
      value: r.value,
      unit: r.unit ?? "",
      referenceLow: r.referenceLow ?? null,
      referenceHigh: r.referenceHigh ?? null,
    };
    if (r.rangeText !== undefined) out.rangeText = r.rangeText;
    if (r.flag !== undefined) out.flag = r.flag;
    return out;
  });
}

// What has to change in the cloud to go from `before` to `after`.
export function diffResults(before: Result[], after: Result[]): { put: Result[]; remove: string[] } {
  const oldIds = new Map(before.map((r) => [resultDocId(r), JSON.stringify(r)]));
  const newIds = new Set<string>();
  const put: Result[] = [];
  for (const r of after) {
    const id = resultDocId(r);
    newIds.add(id);
    if (oldIds.get(id) !== JSON.stringify(r)) put.push(r);
  }
  const remove = [...oldIds.keys()].filter((id) => !newIds.has(id));
  return { put, remove };
}

// Firestore allows 500 writes per batch.
const BATCH = 400;

export async function syncCloudResults(uid: string, before: Result[], after: Result[]): Promise<void> {
  const { put, remove } = diffResults(before, after);
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [
    ...put.map((r) => (b: ReturnType<typeof writeBatch>) =>
      b.set(doc(fbDb(), "users", uid, "results", resultDocId(r)), { ...r, savedAt: serverTimestamp() }),
    ),
    ...remove.map((id) => (b: ReturnType<typeof writeBatch>) => b.delete(doc(fbDb(), "users", uid, "results", id))),
  ];
  for (let i = 0; i < ops.length; i += BATCH) {
    const b = writeBatch(fbDb());
    ops.slice(i, i + BATCH).forEach((op) => op(b));
    await b.commit();
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export async function loadCloudMedications(uid: string): Promise<Medication[]> {
  const snap = await getDocs(collection(fbDb(), "users", uid, "medications"));
  return snap.docs.map((d) => {
    const m = d.data();
    return {
      id: d.id,
      name: str(m.name),
      dose: str(m.dose),
      frequency: str(m.frequency),
      notes: str(m.notes),
      ...(str(m.reason).startsWith("source:") ? { source: str(m.reason).slice(7) } : {}),
    };
  });
}

export async function saveCloudMedication(uid: string, m: Medication): Promise<void> {
  const { id, source, ...fields } = m;
  // startDate, stopDate and reason are no longer asked for. They're saved empty so the
  // published Firestore rules, which still expect them, keep accepting the write.
  // reason now carries the hospital a medication was imported from ("source:<id>"),
  // so "Delete results from this hospital" can find it without a rules change.
  await setDoc(doc(fbDb(), "users", uid, "medications", id), {
    ...fields,
    startDate: "",
    stopDate: "",
    reason: source ? `source:${source}`.slice(0, 100) : "",
    savedAt: serverTimestamp(),
  });
}

export async function deleteCloudMedication(uid: string, id: string): Promise<void> {
  await deleteDoc(doc(fbDb(), "users", uid, "medications", id));
}

export async function deleteAllCloudMedications(uid: string): Promise<void> {
  const meds = await loadCloudMedications(uid);
  for (let i = 0; i < meds.length; i += BATCH) {
    const b = writeBatch(fbDb());
    meds.slice(i, i + BATCH).forEach((m) => b.delete(doc(fbDb(), "users", uid, "medications", m.id)));
    await b.commit();
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const SMOKING: Smoking[] = ["", "never", "former", "current"];

export async function loadCloudHabits(uid: string): Promise<HabitSnapshot[]> {
  const snap = await getDocs(collection(fbDb(), "users", uid, "lifestyle"));
  return snap.docs.map((d) => {
    const h = d.data();
    return {
      date: d.id,
      exerciseMinutes: num(h.exerciseMinutes),
      sleepHours: num(h.sleepHours),
      smoking: SMOKING.includes(h.smoking) ? h.smoking : "",
      alcoholPerWeek: num(h.alcoholPerWeek),
      diet: str(h.diet),
    };
  });
}

// One snapshot per day: saving again on the same day replaces that day's snapshot.
export async function saveCloudHabits(uid: string, date: string, h: Habits): Promise<void> {
  await setDoc(doc(fbDb(), "users", uid, "lifestyle", date), { ...h, savedAt: serverTimestamp() });
}

async function deleteAllCloudHabits(uid: string): Promise<void> {
  const list = await loadCloudHabits(uid);
  for (let i = 0; i < list.length; i += BATCH) {
    const b = writeBatch(fbDb());
    list.slice(i, i + BATCH).forEach((h) => b.delete(doc(fbDb(), "users", uid, "lifestyle", h.date)));
    await b.commit();
  }
}

export async function loadCloudWearables(uid: string): Promise<WearableDay[]> {
  const snap = await getDocs(collection(fbDb(), "users", uid, "wearables"));
  return snap.docs.map((d) => {
    const w = d.data();
    const day = { date: d.id } as WearableDay;
    for (const f of WEARABLE_FIELDS) day[f] = num(w[f]);
    return day;
  });
}

// One summary per day: syncing again replaces that day's summary.
export async function saveCloudWearables(uid: string, days: WearableDay[]): Promise<void> {
  for (let i = 0; i < days.length; i += BATCH) {
    const b = writeBatch(fbDb());
    days.slice(i, i + BATCH).forEach(({ date, ...fields }) =>
      b.set(doc(fbDb(), "users", uid, "wearables", date), { ...fields, source: "health-connect", savedAt: serverTimestamp() }),
    );
    await b.commit();
  }
}

export async function deleteAllCloudWearables(uid: string): Promise<void> {
  const list = await loadCloudWearables(uid);
  for (let i = 0; i < list.length; i += BATCH) {
    const b = writeBatch(fbDb());
    list.slice(i, i + BATCH).forEach((w) => b.delete(doc(fbDb(), "users", uid, "wearables", w.date)));
    await b.commit();
  }
}

// Height lives on the profile document, next to name and date of birth.
export async function loadCloudHeight(uid: string): Promise<number | null> {
  const snap = await getDoc(doc(fbDb(), "users", uid));
  return snap.exists() ? num(snap.data().heightCm) : null;
}

export async function saveCloudHeight(uid: string, heightCm: number): Promise<void> {
  await setDoc(doc(fbDb(), "users", uid), { heightCm, updatedAt: serverTimestamp() }, { merge: true });
}

const VITAL_TYPES: VitalType[] = ["bp", "weight", "rhr"];

export async function loadCloudVitals(uid: string): Promise<VitalReading[]> {
  const snap = await getDocs(collection(fbDb(), "users", uid, "vitals"));
  return snap.docs
    .map((d) => {
      const v = d.data();
      return {
        id: d.id,
        type: v.type,
        date: str(v.date),
        time: str(v.time),
        systolic: num(v.systolic),
        diastolic: num(v.diastolic),
        pulse: num(v.pulse),
        weightKg: num(v.weightKg),
        bpm: num(v.bpm),
      } as VitalReading;
    })
    .filter((r) => VITAL_TYPES.includes(r.type) && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
}

export async function saveCloudVital(uid: string, r: VitalReading): Promise<void> {
  const { id, ...fields } = r;
  await setDoc(doc(fbDb(), "users", uid, "vitals", id), { ...fields, savedAt: serverTimestamp() });
}

export async function deleteCloudVital(uid: string, id: string): Promise<void> {
  await deleteDoc(doc(fbDb(), "users", uid, "vitals", id));
}

async function deleteAllCloudVitals(uid: string): Promise<void> {
  const list = await loadCloudVitals(uid);
  for (let i = 0; i < list.length; i += BATCH) {
    const b = writeBatch(fbDb());
    list.slice(i, i + BATCH).forEach((v) => b.delete(doc(fbDb(), "users", uid, "vitals", v.id)));
    await b.commit();
  }
}

// Deletes the profile, every saved result, medication, habit snapshot, wearable summary and vital reading for this user.
export async function deleteAllCloudData(uid: string): Promise<void> {
  const results = await loadCloudResults(uid);
  await syncCloudResults(uid, results, []);
  await deleteAllCloudMedications(uid);
  await deleteAllCloudHabits(uid);
  await deleteAllCloudWearables(uid);
  await deleteAllCloudVitals(uid);
  await deleteDoc(doc(fbDb(), "users", uid));
}
