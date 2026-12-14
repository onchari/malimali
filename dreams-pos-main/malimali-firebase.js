import {
  getApps,
  getFirestore,
  initializeApp,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

window._fbImports = {
  getApps,
  getFirestore,
  initializeApp,
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  where,
};
