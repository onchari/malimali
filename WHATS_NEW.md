# What is new in version 2.5

**Your sales, payments and closed days were not changed.** Some totals are now worked out differently. Finances shows once which ones, with the figure before and after.

## What you will notice

- **Opening count.** The form starts with what the records say. If your count is different, the app asks what happened and records it as money short or over.
- **Closing count.** It shows cash, M-Pesa and till separately. If something was sold after the count, the app asks you to count again.
- **Closed days.** A late expense or restock needs a reason, and the day shows "Changed after closing".
- **Old dates.** The app asks if the money moved today or back then.
- **Two profits.** Profit on sales is sales less what the goods cost. Profit after costs also takes off expenses, lost stock, unpaid debts and money short.
- **Stock on credit** needs a supplier, and is saved as a purchase you can pay or return.
- **Buying price.** When you change it, say if the price went up or the old one was wrong.
- **Customers.** A payment recorded by mistake can be cancelled. A deposit can pay a debt with one tap.
- **Money check** (under More) lists anything that does not agree, with a button to solve it.

## New in 2.6.0

- **Staging is cut off from the live shop.** It no longer uses the shop's Firebase project. It needs its own (`STAGING_SETUP.md`), and works on one device only until then.
- **No copying.** The buttons that copied the shop's records into Staging, and Staging's records over the shop's, are gone.
- **Same phone.** Staging and the live app no longer share settings, photos or shop details. You sign in to Staging separately.

## New in 2.5.3

- **Cloud rules.** `firestore.rules` now knows two accounts: the owner's phone and the staff phones. Nothing changes until you publish them: follow `SECURITY_SETUP.md`.
- **Staff phones.** If the cloud refuses a change to staff, PINs, limits or business details, the app says so.

## New in 2.5.2

- **Customers.** 0722..., 254722... and +254 722... are now the same number. A customer who disappeared from other phones comes back with their debt. Adding someone who is already in the list no longer clears their details.
- **PINs.** When a PIN changes, other phones ask for the new one. Five wrong tries mean waiting, also when you change a PIN.
- **Lost or sold phone.** Your name at the top > Profile > Remove the shop from this phone.
- **Backups** can have a password. Without it nobody can open the file, so write it down.
- **Safety check** (under More) tests if strangers can read your cloud data.
- **Faster.** Long product lists and shops with thousands of sales open much quicker.
- **Purchase budgets** need the permission "Suppliers and purchases", and warn when the money left does not cover the plan.
- **Import** reads 1,250.50 and 1.250,50, and refuses dates that do not exist.
- **Photos** can be removed from a product, on every phone.

## New in 2.5.1

- **Nothing you typed is lost by accident.** Back and Escape ask first. An unfinished purchase, quotation or transfer is still there when you return.
- **Cart.** "Complete sale" stays in view and shows the amount and how it is paid.
- **More** has a box to find a page by its name.
- **Questions** are asked by the app itself, and the button says what will happen.
- **Closing the day** says so when goods were sold for less than they cost.
- **Phones and tablets.** Sales history, the day's money and the wide lists fit the screen. Long summaries have an X at the top.

## After updating

1. Update every phone. A phone on 2.4 still works beside this one, but it does not know a cancelled customer payment or a debt paid from a deposit, so its customer totals can differ until it is updated.
2. Count the money the next morning as usual.
3. Open More, then Money check, and go through the list.

The limits (KES 200 short, 7 and 31 days) can be changed under More, Permissions.
