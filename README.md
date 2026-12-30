# Mandela General Stores

Offline-first inventory and point-of-sale app. It runs in the browser, stores data on the device, and syncs to Firebase. There is no build step and nothing to install.

## Run it locally

You need Node 22 or later.

```
npm start      # http://127.0.0.1:8765, separate Development database, no cloud sync
npm test
```

The app itself needs nothing installed. The code checker and the browser tests do:

```
npm install
npx playwright install chromium
npm run lint
npm run test:browser   # opens the app with sample data; never contacts Firebase
```

Opening `index.html` directly from disk does not work, because browsers block modules there.

## Release

```
node scripts/release.mjs 1.6
```

Then commit and push to `main`. The script updates the app version, `version.json`, the offline file list, and the cache name, then runs the tests. If a test fails, it undoes the change. Do not skip it: installed devices keep the old version until the cache name changes.

Pushing to the `staging` branch tests the app and publishes it at `/staging/`. Production and Staging use the same source, but not the same data: Staging needs its own Firebase project, see [STAGING_SETUP.md](STAGING_SETUP.md).

Before publishing, download a Production backup from Settings. Update every phone: older versions do not understand changes made by newer ones.

## PINs

Staff change their own PIN in the app: tap the name at the top, then Change PIN. The Super User can change anyone's under Settings > Staff PINs. If the Super User forgets theirs:

```
node scripts/set-pin.mjs onchari
```

Then release and publish, and sign in. The app asks for a new PIN before it opens.

**More > Safety check** lists starting PINs still in use, and what else leaves the shop unprotected.

## Protect the cloud data

Follow [SECURITY_SETUP.md](SECURITY_SETUP.md). Until then, anyone who has the app's address may be able to reach the shop's cloud data.

## Where things are

| Path | Contents |
| --- | --- |
| `js/` | Application code, one folder per feature |
| `styles/` | The design system: colours, components, app frame, screens |
| `Inventory/`, `Sales/` | HTML fragments and styles |
| `Sync_UI_plugin/` | Optional sync panel |
| `sw.js` | Offline cache and background sync |
| `scripts/` | Release, Staging, and PIN tools |
| `tests/` | Automated tests |

See [ARCHITECTURE.md](ARCHITECTURE.md) for every module and how they connect.
