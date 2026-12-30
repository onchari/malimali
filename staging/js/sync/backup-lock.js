// Locks a backup file with a password, so it can be kept on a drive or in an
// email. Without the password nobody can open it, also not the shop.

const LOCKED_FORMAT = "malimali-locked-backup";
const LOCK_ROUNDS = 600000;

const toBase64 = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

async function keyFrom(password, salt, rounds) {
  const typed = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, typed, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const isLocked = (file) => file?.format === LOCKED_FORMAT;

export async function lockBackup(backup, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const content = new TextEncoder().encode(JSON.stringify(backup));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(password, salt, LOCK_ROUNDS), content));
  return { format: LOCKED_FORMAT, formatVersion: 1, createdAt: backup.createdAt, rounds: LOCK_ROUNDS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data) };
}

export async function unlockBackup(file, password) {
  if (!(file.rounds > 0 && file.rounds <= 5000000)) throw new Error("This backup file is damaged");
  const key = await keyFrom(password, fromBase64(file.salt), file.rounds);
  try {
    const content = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(file.iv) }, key, fromBase64(file.data));
    return JSON.parse(new TextDecoder().decode(content));
  } catch (error) {
    throw new Error("The password is not correct, or the file is damaged", { cause: error });
  }
}
