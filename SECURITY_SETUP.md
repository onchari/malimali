# Close the shop's cloud data to everyone else

The app's web address and Firebase key are public, as with every web app. What protects the data is Firebase's security rules. These steps let only the shop's own accounts in.

Do them in this order. If the rules are published before every phone is updated and signed in, the phones left out stop syncing. Their changes stay on the phone and upload after they sign in.

1. **Back up.** In the app, download a Production backup from Settings and keep the file somewhere safe.
2. **Update every phone** to version 1.5 or later. Older versions cannot sign in.
3. **Switch on sign-in.** In the [Firebase console](https://console.firebase.google.com), open the project `mandela-generals`, then Authentication > Sign-in method, and enable **Email/Password**.
4. **Create two accounts.** Under Authentication > Users, add one user for the owner's phone and one for the staff phones. Use emails you control, and a different long password for each. Do not give staff the owner's password. (One account for all phones also works, with less protection: see the end of this page.)
5. **Stop strangers registering.** Under Authentication > Settings > User actions, untick **Enable create (sign-up)**.
6. **Sign in on every phone.** In the app, log in as the Super User, open Settings > Cloud Account and enter the owner's account on your own phone and the staff account on the others. Check that it says the phone is signed in.
7. **Save the current rules.** Under Firestore Database > Rules, copy what is there into a text file, in case you need to go back.
8. **Publish the new rules.** Open `firestore.rules` and fill in the emails at the top, in small letters: `CHANGE-ME-OWNER@example.com` and `CHANGE-ME-STAFF@example.com`. Paste the whole file into the Rules page. Before you press Publish, open **Rules Playground** on the same page and try to read `/sales/test`: signed out must be refused, and signed in with the owner's email (provider: password) must be allowed.
9. **New phones.** On the sign-in page, open **New phone? Connect it to the shop** and enter the staff account's email and password once. The phone then gets the shop's data and everyone's real PINs.
10. **Check.** Make a small change on one phone and see it arrive on another. Then open the app in a private browser window without signing in: it must not be able to download anything. If a phone stops syncing and you cannot see why, publish the rules you saved in step 7 again.

## What the rules allow

| | Owner's phone | Staff phone | Anyone else |
| --- | --- | --- | --- |
| Read the shop's data | Yes | Yes | No |
| Add and change sales, stock, money, customers | Yes | Yes | No |
| Change staff members' PINs | Yes | Yes | No |
| Change the super user's PIN | Yes | No | No |
| Change staff, permissions, limits, business details | Yes | No | No |
| Remove records for good (**Delete all data**) | Yes | No | No |
| Read or write anything that is not the shop's data | No | No | No |

Every record must also carry the server's time and the name of the phone that wrote it.

Make owner changes, restores and **Delete all data** on the owner's phone. If the super user changes one of these on a staff phone, it stays on that phone only and the app says so.

## If a phone is lost

Change the password of the account that phone used in the Firebase console, and sign in again on the other phones with that account. Then change the staff PINs under Settings > Staff PINs. Other phones can keep working for up to an hour before they ask for the new password.

## What this does not do

- All staff phones share one account, so the cloud cannot tell a clerk from a user there. The app decides what each PIN may do.
- A signed-in staff phone can still read everything, including cost prices and coded PINs, and can change sales and money records. The app stops ordinary misuse, not someone with technical skill who holds that phone.
- The rules do not check amounts. A wrong check would refuse old records or records from an older version, and those phones would stop syncing.

Separate protection per person needs one Firebase account per staff member.

## With one account for all phones

Write the same email in both places in `firestore.rules`. Strangers are still kept out, but every phone then counts as the owner's.
