// Saves each user's profile and parsed lab results in Firestore:
//   users/{uid}               profile (name, date of birth, gender)
//   users/{uid}/results/{id}  one document per result
// Only parsed results are stored, never the PDF files.
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { fbDb } from "./firebase";
import { EMPTY_PROFILE, type Profile } from "./profile";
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

// Deletes the profile and every saved result for this user.
export async function deleteAllCloudData(uid: string): Promise<void> {
  const results = await loadCloudResults(uid);
  await syncCloudResults(uid, results, []);
  await deleteDoc(doc(fbDb(), "users", uid));
}
