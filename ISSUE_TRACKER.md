# Issue Tracker

What is still open after version 2.5.2. Finished entries are removed.

| ID | Priority | Finding | Where |
|---|---|---|---|
| AUTH-001 | Medium | The cloud can tell the owner's phone from staff phones, but not one staff member from another. A staff phone can read everything and change sales and money records. Needs one Firebase account per person. | `js/auth/`, `firestore.rules` |
| AUTH-002 | Medium | Records on a phone are not encrypted. **Remove the shop from this phone** (profile) deletes them. | `js/settings/leave-phone.js` |
| SYNC-001 | Medium | Firebase SDK 10.12 should be updated. Test it on Staging with real phones first; it cannot be tested offline. | `js/sync/firebase-sdk.js`, `sw.js` |
| SYNC-002 | Medium | When two phones change the same field, the newest wins without a note for the user. | `js/sync/apply-remote.js` |
| SYNC-003 | Medium | Downloaded records are saved one at a time. A stopped download goes on later, but part of it can be visible until then. | `js/sync/pull.js` |
| SYNC-004 | Medium | A phone with an old version may still write to the cloud. | `js/config`, `firestore.rules` |
| CODE-001 | Low | Older functions longer than 130 lines, most of them in sync and the database. `eslint.config.mjs` names the files. Write tests first, then split one at a time. | `js/sync/push.js`, `js/db/schema.js` |
| CODE-002 | Low | `app.css` holds the styles of older screens. Rules that `styles/` replaced are gone; the rest is still used. | `app.css` |
| CODE-003 | Low | The policy still allows inline styles (`style="..."`). Scripts are not allowed. | `index.html` |
