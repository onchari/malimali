// Resets a forgotten PIN: node scripts/set-pin.mjs <username>
// It replaces the PIN chosen in the app. Change it again in the app afterwards,
// because this one can be read in the published files.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { root } from "./app-files.mjs";

const username = process.argv[2];
const file = path.join(root, "js/auth/users.js");
const source = readFileSync(file, "utf8");
const pattern = new RegExp(
  `(username: "${String(username).replace(/\W/g, "")}",\\s+pinHash: ")[0-9a-f]{64}(",\\s+pinResetAt: ")[^"]*(")`,
);
if (!username || !pattern.test(source)) {
  console.error("Usage: node scripts/set-pin.mjs <username>. User not found.");
  process.exit(1);
}

const prompt = createInterface({ input: process.stdin, output: process.stdout });
const pin = (await prompt.question(`New PIN for ${username} (6 to 12 digits): `)).trim();
prompt.close();
if (!/^\d{6,12}$/.test(pin)) {
  console.error("The PIN must be 6 to 12 digits. Nothing was changed.");
  process.exit(1);
}
const hash = createHash("sha256").update(pin).digest("hex");
writeFileSync(file, source.replace(pattern, `$1${hash}$2${new Date().toISOString()}$3`));
console.log("PIN reset. Run node scripts/release.mjs, then publish.");
