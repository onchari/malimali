// User accounts, roles and PIN checks.

// ===== AUTH / LOGIN =====
// These are the starting PINs. Each user replaces theirs inside the app
// (their name at the top > Change PIN), which is stored salted in js/auth/pins.js.
export const USERS = [
  {
    username: "onchari",
    pinHash: "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4",
    pinResetAt: "",
    name: "Onchari",
    role: "super",
    roleLabel: "Super User",
    // Super: access to everything
    tabs: ["dash", "inventory", "sell", "operations", "settings"],
  },
  {
    username: "vanice",
    pinHash: "38083c7ee9121e17401883566a148aa5c2e2d55dc53bc4a94a026517dbff3c6b",
    pinResetAt: "",
    name: "Vanice",
    role: "user",
    roleLabel: "User",
    // User: everything except Settings
    tabs: ["dash", "inventory", "sell", "operations"],
  },
  {
    username: "trevor",
    pinHash: "ceaa28bba4caba687dc31b1bbe79eca3c70c33f871f1ce8f528cf9ab5cfd76dd",
    pinResetAt: "",
    name: "Trevor",
    role: "clerk",
    roleLabel: "Clerk",
    // Clerk: view stock + add stock
    tabs: ["inventory", "sell"],
  },
];

export async function hashPin(pin) {
  try {
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(String(pin)),
      );
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch (e) {}
  return null;
}
