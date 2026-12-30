# Give Staging its own Firebase project

Staging is for testing. From version 2.6.0 it never uses the live shop's Firebase project (`mandela-generals`). Until you follow these steps it works on one device only, without a cloud.

1. **Create the project.** In the [Firebase console](https://console.firebase.google.com), choose **Add project** and name it, for example, `mandela-staging`. Then open Firestore Database and create a database in production mode.
2. **Add a web app.** Under Project settings > General > Your apps, add a **Web app**. Firebase shows a `firebaseConfig` with an `apiKey`, a `projectId` and other values.
3. **Fill it in.** Copy those values into `STAGING_PROJECT` in `js/core/firebase-projects.js`. Do not touch `PRODUCTION_PROJECT`. If you enter the live project by mistake, Staging stays off.
4. **Create a test account.** Under Authentication, enable **Email/Password**, add a user, and switch off sign-up. Do not use the password of the live shop.
5. **Publish the rules.** Copy `firestore.rules`, change `collectionPrefix()` to return `'stage_'`, fill in the test account's email in both lists, and publish it **in the Staging project**.
6. **Publish the app** to the `staging` branch and open the Staging site. Settings > Cloud sync must show your new project's name. Sign in there under Cloud Account.
7. **Load test data.** In Staging, press **Reset Staging database & load sample data** on every device that was used for Staging before. Older versions could copy the live shop's records into Staging, and those copies are still on such devices.

## Remove the old test data from the live project

Older versions kept Staging in the live project, in lists that start with `stage_`. The new app does not use them, and the new rules refuse them. You can delete them in the Firebase console of `mandela-generals`. **Delete only lists whose names start with `stage_`.** The lists without it are the live shop.

## Testing with real records

Do not. Backups and copies of the live shop hold customers' names, phone numbers and debts. Use the sample data.
