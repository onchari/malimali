// Loads the Firebase SDK from its CDN. It is a separate entry point so the app
// still starts offline when the CDN cannot be reached.
import { countCloudUse } from "./usage.js?build=3d98d81207b7";
import {
  initializeApp,
  getApp,
  getApps,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocsFromServer,
  getCountFromServer,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  startAfter,
  limit,
  documentId,
  runTransaction,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  getAuth,
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

window._fbImports = countCloudUse({
  getAuth,
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signOut,
  initializeApp,
  getApp,
  getApps,
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  // Plain getDocs answers "nothing there" when the internet drops. Reading from
  // the server fails instead, so a half-finished download is never taken as done.
  getDocs: getDocsFromServer,
  getCountFromServer,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  startAfter,
  limit,
  documentId,
  runTransaction,
  Timestamp,
});
