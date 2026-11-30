// Firebase setup. The config comes from Vercel environment variables
// (VITE_FIREBASE_*). These values identify the project; they are not secret.
// Access to data is controlled by the Firestore security rules in firestore.rules.
import { initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, type Firestore } from "firebase/firestore";

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
};

// Names of the settings missing from this build (names only, never values),
// shown on the "Setup needed" screen to make a Vercel setup mistake easy to spot.
export const missingFirebaseSettings: string[] = (
  [
    ["VITE_FIREBASE_API_KEY", config.apiKey],
    ["VITE_FIREBASE_AUTH_DOMAIN", config.authDomain],
    ["VITE_FIREBASE_PROJECT_ID", config.projectId],
    ["VITE_FIREBASE_APP_ID", config.appId],
  ] as const
)
  .filter(([, v]) => !v || !String(v).trim())
  .map(([name]) => name);

export const firebaseConfigured = missingFirebaseSettings.length === 0;

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

function init() {
  if (app) return;
  if (!firebaseConfigured) throw new Error("Firebase is not configured");
  app = initializeApp(config);
  auth = getAuth(app);
  // Results have optional fields (rangeText, flag); skip the ones that are missing.
  db = initializeFirestore(app, { ignoreUndefinedProperties: true });
  // Local testing against the Firebase emulators: set VITE_FIREBASE_EMULATOR=true.
  if (env.VITE_FIREBASE_EMULATOR === "true") {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
  }
}

export function fbAuth(): Auth {
  init();
  return auth!;
}

export function fbDb(): Firestore {
  init();
  return db!;
}
