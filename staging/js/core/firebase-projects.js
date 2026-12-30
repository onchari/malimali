// The Firebase projects of the app. These values are not secret: every web app
// sends them to the browser. The security rules protect the data.

/** The live shop. */
export const PRODUCTION_PROJECT = Object.freeze({
  apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
  authDomain: "mandela-generals.firebaseapp.com",
  projectId: "mandela-generals",
  storageBucket: "mandela-generals.firebasestorage.app",
  messagingSenderId: "467998749242",
  appId: "1:467998749242:web:222226a3a0e767eb067b03",
  measurementId: "G-W184ZWRGJH",
});

/**
 * Staging: a second Firebase project with test data only. Copy its values from
 * Firebase console > Project settings > Your apps. While they are empty, or name
 * the live project, Staging works on the device only and never uses the cloud.
 * See STAGING_SETUP.md.
 */
export const STAGING_PROJECT = Object.freeze({
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
});
