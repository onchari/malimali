// Staff added or changed inside the app, and what each role may do. Both are
// shared records, so every phone uses them after it syncs.

import { addNamedRecord, listRecords, saveRecord } from "../records/store.js?build=f2f2b6aaa7da";
import { readSharedValue, saveSharedValue } from "../settings/shared-settings.js?build=f2f2b6aaa7da";
import { USERS } from "./users.js?build=f2f2b6aaa7da";
import { PERMISSION_NAMES, completePermissions, setPermissions } from "./access.js?build=f2f2b6aaa7da";

export const ROLE_NAMES = { super: "Super user", user: "User", clerk: "Clerk" };
const ROLE_TABS = {
  super: ["dash", "inventory", "sell", "operations", "settings"],
  user: ["dash", "inventory", "sell", "operations"],
  clerk: ["inventory", "sell"],
};

/** Bring the account list and permissions up to date with the saved records. */
export async function loadStaff() {
  const [records, permissions] = await Promise.all([listRecords("staff"), readSharedValue("permissions")]);
  for (const record of records.reverse()) {
    let user = USERS.find((entry) => entry.username === record.username);
    if (!user) USERS.push((user = { username: record.username, pinHash: "", pinResetAt: "" }));
    const role = ROLE_NAMES[record.role] ? record.role : "clerk";
    Object.assign(user, {
      name: record.name || user.name || record.username,
      phone: record.phone || "",
      role,
      roleLabel: ROLE_NAMES[role],
      tabs: ROLE_TABS[role],
      disabled: !!record.disabled,
      createdAt: record.createdAt,
    });
  }
  // A shop must always have someone who can open Staff.
  if (!USERS.some((user) => user.role === "super" && !user.disabled)) USERS[0].disabled = false;
  setPermissions(completePermissions(permissions));
}

/** One record per username, whichever phone saves it. */
export async function saveStaff(values) {
  const known = (await listRecords("staff")).find((record) => record.username === values.username);
  if (known) await saveRecord("staff", values, known.id);
  else await addNamedRecord("staff", values, values.username);
  await loadStaff();
}

export async function savePermissions(permissions) {
  await saveSharedValue("permissions", { ...permissions, known: Object.keys(PERMISSION_NAMES) });
  await loadStaff();
}
