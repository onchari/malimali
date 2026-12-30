// The shop's Firebase account. Optional until the security rules require it:
// see firestore.rules and SECURITY_SETUP.md.

import { db } from "../db/connection.js?build=51b86018488d";
import { dbDelete, dbPut } from "../db/store.js?build=51b86018488d";
import { fbApp } from "./state.js?build=51b86018488d";
import { waitForFbImports } from "./connection.js?build=51b86018488d";

let watched = null;

/** Wait for a remembered sign-in, and keep its token for background sync. */
export async function prepareCloudAuth(app) {
  const { getAuth, onIdTokenChanged } = await waitForFbImports();
  if (!getAuth || watched === app) return;
  watched = app;
  const auth = getAuth(app);
  await Promise.race([auth.authStateReady?.(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  onIdTokenChanged(auth, async (user) => {
    if (!db) return;
    if (!user) return dbDelete("sync_meta", "cloud_token");
    const { token, expirationTime } = await user.getIdTokenResult();
    await dbPut("sync_meta", { key: "cloud_token", token, until: Date.parse(expirationTime) });
  });
}

const auth = () => (window._fbImports?.getAuth && fbApp ? window._fbImports.getAuth(fbApp) : null);

export const cloudUser = () => auth()?.currentUser?.email || "";

export async function signInToCloud(email, password) {
  if (!auth()) throw new Error("Connect to the internet first");
  if (!email || !password) throw new Error("Enter the email and password");
  try {
    await window._fbImports.signInWithEmailAndPassword(auth(), email, password);
  } catch (error) {
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(error.code))
      throw new Error("The email or password is not correct", { cause: error });
    if (/operation-not-allowed|configuration-not-found/.test(error.code))
      throw new Error("Email sign-in is not switched on yet. Ask the person who set up the app", { cause: error });
    throw error;
  }
}

export const signOutOfCloud = () => window._fbImports.signOut(auth());
