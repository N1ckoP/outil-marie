/**
 * cloud.ts - Firebase (Auth + Firestore) backend, active only when VITE_FIREBASE_PROJECT_ID is
 * set at build time (see .env.example / DEPLOIEMENT.md). Without it the app keeps running fully
 * locally on IndexedDB, exactly as before — that's also what the test suite exercises.
 *
 * Firestore layout (one document per record, so two users editing two different activities never
 * overwrite each other):
 *   app/settings              { json }   schema_version + appState.settings
 *   activities/{id}           { json }   one Activity
 *   activity_versions/{vid}   { activityId, json }
 *   recon_decisions/{key}     { json }
 *   users/{uid}               { role: "full_access" | "dashboard_only" }  (managed by an admin)
 *
 * ponytail: records are stored as JSON strings rather than native Firestore maps — exact
 * round-trip, no nested-array/undefined restrictions, no per-field schema to maintain. Upgrade to
 * native fields only if server-side queries on activity fields are ever needed.
 *
 * favorites / selected_year / selected_quarters are per-user UI preferences: kept in
 * localStorage in cloud mode rather than shared across the team.
 */
import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, type User } from "firebase/auth";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  where,
  writeBatch,
  setDoc,
  deleteDoc,
  type Firestore,
  type WriteBatch
} from "firebase/firestore";
import type { UserRole } from "./permissions.ts";

const env = (import.meta as any).env ?? {};
export const CLOUD_ENABLED = Boolean(env.VITE_FIREBASE_PROJECT_ID);

const app = CLOUD_ENABLED
  ? initializeApp({
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID
    })
  : null;
export const auth = app ? getAuth(app) : null;
const fs = app
  ? initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true
    })
  : null;
const db = () => fs as Firestore;

// ---------- Auth ----------

let currentRole: UserRole | null = null;
export const getCloudRole = () => currentRole;

export function watchAuth(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth!, cb);
}
export const signIn = (email: string, password: string) => signInWithEmailAndPassword(auth!, email, password);
export const resetPassword = (email: string) => sendPasswordResetEmail(auth!, email);
export const signOutUser = () => signOut(auth!);

// A signed-in account only gets in if an admin created users/{uid} for it (Firestore rules
// enforce the same thing server-side, this just gives a clear message instead of permission errors).
export async function loadRole(uid: string): Promise<UserRole | null> {
  const snap = await getDoc(doc(db(), "users", uid));
  const role = snap.exists() ? snap.data().role : null;
  currentRole = role === "full_access" || role === "dashboard_only" ? role : null;
  return currentRole;
}

// ---------- App state (settings + activities) ----------

// Last JSON known to be in Firestore, per document — saveCloudState() only writes what differs,
// and the realtime listener updates these when someone else changes something.
let settingsJson: string | null = null;
const activityJson = new Map<string, string>();

const PREFS_KEY = "outil_marie_cloud_prefs";
function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
  } catch {
    return {};
  }
}

function assembleState() {
  const s = settingsJson ? JSON.parse(settingsJson) : {};
  return {
    ...loadPrefs(),
    schema_version: s.schema_version,
    settings: s.settings,
    activities: [...activityJson.values()].map(j => JSON.parse(j))
  };
}

/** Same contract as getAppStateFromDb(): the whole appState-shaped blob, or null if nothing stored yet. */
export async function loadCloudState(): Promise<any | null> {
  const [settingsSnap, activitiesSnap] = await Promise.all([getDoc(doc(db(), "app", "settings")), getDocs(collection(db(), "activities"))]);
  settingsJson = settingsSnap.exists() ? settingsSnap.data().json : null;
  activityJson.clear();
  activitiesSnap.forEach(d => activityJson.set(d.id, d.data().json));
  if (!settingsJson && activityJson.size === 0) return null;
  return assembleState();
}

// Firestore batches cap at 500 operations.
async function commitInChunks(ops: Array<(b: WriteBatch) => void>) {
  for (let i = 0; i < ops.length; i += 450) {
    const batch = writeBatch(db());
    ops.slice(i, i + 450).forEach(op => op(batch));
    await batch.commit();
  }
}

/** Same contract as saveAppStateToDb(): persists the whole appState, but only writes changed documents. */
export async function saveCloudState(state: any): Promise<void> {
  const { favorites, selected_year, selected_quarters } = state;
  localStorage.setItem(PREFS_KEY, JSON.stringify({ favorites, selected_year, selected_quarters }));
  // Read-only accounts still "save" favorites/period choices; never send shared data (the rules would refuse it).
  if (currentRole !== "full_access") return;

  const prevSettings = settingsJson;
  const prevActivities = new Map(activityJson);
  const ops: Array<(b: WriteBatch) => void> = [];
  const meta = { updated_at: new Date().toISOString(), updated_by: auth?.currentUser?.email ?? "" };

  const sJson = JSON.stringify({ schema_version: state.schema_version, settings: state.settings });
  if (sJson !== settingsJson) {
    settingsJson = sJson;
    ops.push(b => b.set(doc(db(), "app", "settings"), { json: sJson, ...meta }));
  }
  const seen = new Set<string>();
  for (const act of state.activities as any[]) {
    seen.add(act.id);
    const json = JSON.stringify(act);
    if (activityJson.get(act.id) === json) continue;
    activityJson.set(act.id, json);
    ops.push(b => b.set(doc(db(), "activities", act.id), { json, ...meta }));
  }
  for (const id of prevActivities.keys()) {
    if (seen.has(id)) continue;
    activityJson.delete(id);
    ops.push(b => b.delete(doc(db(), "activities", id)));
  }
  if (ops.length === 0) return;

  // Caches are updated before the commit (not after) so a remote-change refresh arriving while
  // this write is in flight doesn't resurrect the pre-save version of what we just edited.
  // ponytail: awaiting commit blocks while offline; fine for an office app, revisit if offline use matters.
  try {
    await commitInChunks(ops);
  } catch (e) {
    settingsJson = prevSettings;
    activityJson.clear();
    prevActivities.forEach((v, k) => activityJson.set(k, v));
    throw e;
  }
}

/** Calls onChange whenever another user (or tab) changes settings or an activity. */
export function subscribeCloudChanges(onChange: () => void) {
  onSnapshot(collection(db(), "activities"), snap => {
    let changed = false;
    snap.docChanges().forEach(c => {
      if (c.doc.metadata.hasPendingWrites) return; // our own write echoing back
      if (c.type === "removed") {
        changed = activityJson.delete(c.doc.id) || changed;
      } else if (activityJson.get(c.doc.id) !== c.doc.data().json) {
        activityJson.set(c.doc.id, c.doc.data().json);
        changed = true;
      }
    });
    if (changed) onChange();
  });
  onSnapshot(doc(db(), "app", "settings"), snap => {
    if (snap.metadata.hasPendingWrites || !snap.exists() || snap.data().json === settingsJson) return;
    settingsJson = snap.data().json;
    onChange();
  });
}

/** Re-reads the assembled state from the in-memory cache the listener keeps current. */
export const getCachedCloudState = async () => assembleState();

// ---------- Activity versions & reconciliation decisions ----------

export async function addCloudActivityVersion(record: any) {
  await setDoc(doc(db(), "activity_versions", record.versionId), { activityId: record.activityId, json: JSON.stringify(record) });
}

export async function getCloudActivityVersions(activityId: string): Promise<any[]> {
  const snap = await getDocs(query(collection(db(), "activity_versions"), where("activityId", "==", activityId)));
  return snap.docs.map(d => JSON.parse(d.data().json));
}

export async function deleteCloudActivityVersions(versionIds: string[]) {
  await commitInChunks(versionIds.map(id => (b: WriteBatch) => b.delete(doc(db(), "activity_versions", id))));
}

export async function clearCloudActivityVersions() {
  const snap = await getDocs(collection(db(), "activity_versions"));
  await deleteCloudActivityVersions(snap.docs.map(d => d.id));
}

// Decision keys look like "892-1||RI001" and may contain "/", which Firestore ids can't.
const reconDoc = (key: string) => doc(db(), "recon_decisions", encodeURIComponent(key));

export async function getCloudReconDecisions(): Promise<any[]> {
  const snap = await getDocs(collection(db(), "recon_decisions"));
  return snap.docs.map(d => JSON.parse(d.data().json));
}
export const saveCloudReconDecision = (decision: any) => setDoc(reconDoc(decision.key), { json: JSON.stringify(decision) });
export const deleteCloudReconDecision = (key: string) => deleteDoc(reconDoc(key));
