# Money Buddies

A shared expense tracker for Koshika and Brijesh. It is a website you can install on your phone as an app (a PWA). There is no Android APK.

- **Shared data:** one JSON file in a Google Drive folder that both of you can open.
- **Device copy:** each phone keeps a saved copy in IndexedDB so the app opens fast. When that copy is not fresh, the app says so at the top.
- **Alerts:** when one of you saves a payment, the other gets an in-app notification (badge and list). With the push server set up, they also get a phone notification when the app is closed.

## 1. Test it on this computer (no Google needed)

```
cd C:\Users\Admin\money-buddies
npm run dev
```

Open http://localhost:5173, then choose **Start demo as Koshika**. Use the "Open second tab" link in the purple banner to act as Brijesh in another tab. Demo data stays in this browser only.

Run the automated tests with `npm test`.

## 2. Put it online with the free database (recommended)

The shared data is kept in Netlify Blobs, the free storage that comes with a Netlify site. No Google setup is needed.

1. Make a free account at https://app.netlify.com.
2. In this folder, run `npx netlify login` and click **Authorize** in the browser.
3. Run `npx netlify init` (choose "Create & configure a new site"), then `npx netlify deploy --prod`.
4. In Netlify > your site > **Site configuration > Environment variables**, add `FAMILY_PASSCODE`: a passphrase only the two of you know, for example four random words. It is never stored in the code. Deploy again.
5. On the first phone, open the site, enter the passcode, pick your name and (optionally) both emails for alerts, then tap **Connect**. This creates the shared data.
6. On the second phone, open the site, enter the same passcode, pick the other name and tap **Connect**.

How it is protected: every request needs the passcode; it is compared on the server only, and after 10 wrong tries in 15 minutes that device is blocked for 15 minutes. Saves never overwrite each other: if both of you save at once, the second phone merges and saves again. The server keeps a copy from the start of each day for 30 days (Data & backups > Daily server backups).

To change the passcode, change `FAMILY_PASSCODE` in Netlify and deploy again. Each phone then asks for the new one.

## 2b. Or use Google Drive instead (about 15 minutes)

1. Go to https://console.cloud.google.com and create a project, for example "Money Buddies".
2. Under **APIs & Services > Library**, enable **Google Drive API** and **Google Picker API**.
3. Under **OAuth consent screen**, choose **External**, give it a name and your email, and add the scopes `drive.file`, `openid` and `email`. Leave it in **Testing** and add both Gmail addresses (Koshika and Brijesh) as **Test users**.
4. Under **Credentials > Create credentials > OAuth client ID**, choose **Web application**. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173` (for testing)
   - your live site address, for example `https://money-buddies-ks.netlify.app`
5. Under **Credentials > Create credentials > API key**, create a key. Restrict it to the **Google Picker API**, and to HTTP referrers for your site address and `localhost:5173`.
6. Copy the **project number** from the project settings (Cloud console > the project menu > Project settings).
7. Put the client ID, API key and project number into `public/config.js`. These are public identifiers, not secrets.

The app asks for `drive.file` only. That means it can see just the files it created, or files you choose in the Google file picker. It cannot see the rest of your Drive.

### First use

- **Koshika** (on one phone): Connection > Sign in with Google > pick "I am Koshika" > enter Brijesh's Gmail > **Create shared folder and file**. Google Drive emails Brijesh about the share.
- **Brijesh:** Connection > Sign in with Google > **Open the file shared with me** > pick `money-buddies-data.json` > choose "Brijesh".

## 3. Host it for free (Netlify, if you chose Google Drive)

Netlify hosts the website and the small push-notification server together.

1. Make a free account at https://app.netlify.com.
2. In this folder, run:
   ```
   npx netlify-cli login
   npx netlify-cli init        (choose "Create & configure a new site")
   npx netlify-cli deploy --prod
   ```
3. Add the live address to the OAuth client's **Authorized JavaScript origins** and to the API key's referrers (step 2 above).

### Push notifications (phone alerts when the app is closed)

1. Run `npm run vapid` to make a key pair. Keep the private key secret.
2. In Netlify > Site configuration > Environment variables, add:

| Name | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | public key from step 1 |
| `VAPID_PRIVATE_KEY` | private key from step 1 |
| `VAPID_SUBJECT` | `mailto:` followed by your own email |
| `GOOGLE_CLIENT_ID` | the OAuth client ID |
| `ALLOWED_EMAILS` | both Gmail addresses, comma-separated |

3. Deploy again (`npx netlify-cli deploy --prod`).
4. On each phone: Settings > **Turn on alerts** > Allow. Use **Send a test notification** to check.

Without these variables the app still works. Alerts then show only when the app is open (it checks every 30 seconds) or the next time it is opened. Those are not instant.

How the push server stays safe: every request carries the person's Google sign-in. The server checks it with Google, reads the shared file with it, and sends an alert only for an entry already saved in that file by that person. Each alert is sent once.

### Email alerts (optional)

Email is sent for new entries (to the other person), for the 9 pm reminder (if switched on in Settings), and for the 9 am "not closed yesterday" alert. It uses any SMTP mailbox. With Gmail:

1. Turn on 2-Step Verification on the Gmail account that will send the mail.
2. Google Account > Security > **App passwords** > create one for "Mail". Keep it secret.
3. Add these Netlify environment variables, then deploy again:

| Name | Value |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | the sending Gmail address |
| `SMTP_PASS` | the app password from step 2 |
| `MAIL_FROM` | optional, e.g. `Money Buddies <the same address>` |
| `APP_URL` | optional, the live site address (used for links in the mail) |

Each person's email is the Google account they linked in the app. Settings shows "Email is set up" when the server has these values.

### Scheduled jobs

Netlify runs two scheduled functions (times are in UTC in the code):

- `nightly-reminder` at 9:00 pm India time: "Add today's expenses" push to both people (and email if switched on).
- `missed-day` at 9:00 am India time: if someone did not tap **Done for today** for yesterday, the other person gets a push and an email, and the person who missed gets a nudge. It starts only after you have closed at least one day, and it never blocks anyone from adding entries.

To change the times, edit the `schedule` line in `netlify/functions/nightly-reminder.mjs` or `missed-day.mjs`.
## 4. Install on the phone

- **Android (Chrome):** open the site > menu (three dots) > **Install app**.
- **iPhone (Safari):** Share > **Add to Home Screen**. Phone alerts need iOS 16.4 or later and only work from the Home Screen app.

## Features at a glance

- **Dashboard:** this month's savings, income and spending, per person and Together, quick add buttons.
- **Layout:** a sidebar on computers that folds to icons with the arrow button at its top, a top bar with greeting, search and profile, and a bottom bar on phones. Views for You, your partner, Together and Everyone.
- **Look:** six colour palettes (Aurora, indigo and violet, is the default) with gradient buttons and smooth charts. Light or Dark (true black): tap the sun/moon button in the top bar, or choose Light, Dark or Same as device in Settings > Appearance. Saved per device.
- **Monthly split:** set the money for the month and how much goes to each category (food, travel, rent and so on). It repeats every month. You get an alert when a category reaches 80% and when it goes over. Money you do not split counts as savings. Each person sets their own; either of you can set Together. In the Together split you can choose who looks after each category for the month (for example Brijesh looks after Food, Koshika looks after Travel). The choice carries forward to later months until you change it, and each person sees their jobs on their own split.
- **Gifts:** put an amount in the Gifts line of your split to set money aside for your partner. Ask your partner for something, with a product link and price. They can plan it, record that they bought it, and mark it given. Planning and buying do not alert the person who asked, and they keep seeing "Asked" until it is given. The purchase is saved as a normal Gifts expense with the note "Gift", so it still shows in the shared transaction list.
- **Recurring payments:** rent, bills, subscriptions and salary with the next due date. Record now adds the entry and moves the date forward.
- **Payment method:** UPI, card, cash and so on, on each entry, with a filter on Transactions. The last one used is remembered.
- **CSV export:** Transactions > Export CSV exports the filtered list (opens in Excel or Google Sheets).
- **Analytics:** spending trend against last month, categories, income vs expenses by week, month, quarter or year, category detail with change, weekly bars, who spent, payment methods, day of the week, biggest expenses and a period table. "Filters & options" opens a panel to choose whose money, dates, grouping, comparison and which charts to show.
- **Apps & shops:** quick picks for Blinkit, Zepto, Swiggy, Zomato, Amazon, Flipkart, Uber and others on the expense form. Picking one fills the note and category. Analytics shows an Apps & shops card, matched from the note.
- **Done for today:** the button sits in the top bar. Tapping it closes the day and opens a summary of today: spent, earned, how it compares with your daily average, where the money went, both of you, and your last 7 days. A good day gets confetti. Each evening, add the day's expenses and tap Done for today. After closing, the app says whether today was under or over your daily share of the monthly split (or profit or loss for the day if no split is set). Both of you can see who has closed the day. After 8 pm an evening banner reminds you if you have not.
- **Daily calendar:** each day shaded by how much was spent, with dots for who spent. The filter button picks this month (default), last month, the last 7 days, this year or custom dates. Tap a day for the split by person and the entries.
- **Ways to spend less:** simple rules from your own entries (a category running above its usual level, one category taking a big share, many small payments, weekend spending, savings rate, who is paying shared costs). Rent, bills, health, education, EMI and insurance are never suggested as cuts.
- **Goal plans:** give a goal a "reach it by" month and the app shows the amount needed each month, whether your recent savings cover it, and which non-essential categories to trim if not.
- **Monthly PDF report:** Reports > Monthly PDF report > Download or Save to Drive. Last month's report is saved to the shared Drive folder automatically the first time either of you opens the app in a new month (switch off in Settings). Amounts in the PDF show "Rs" instead of the rupee sign, because the built-in PDF font has no rupee sign.
## Rules the app follows

- Amounts are stored in paise (whole numbers), so totals never drift.
- Transfers move money between accounts. They are not counted as income or spending.
- "Together" totals = entries marked Shared or Home.
- Deleting keeps the entry as "deleted" in the history and tells the other person.
- Edits do not send a "new payment" alert. You can turn on "edited" alerts in Settings.
- Transfers between one person's own accounts send no alert (setting).
- An entry is alerted only after it is saved to the shared file. If saving fails, nothing is sent.
- If both of you save at the same moment, no entry is lost. If both edit the same entry, the second edit is refused with a message, so nothing is overwritten.

## Backups

- More > Data: download the full data as JSON, or import and restore from a JSON file.
- The last 20 synced copies are kept on each device.
- Google Drive's own version history can be listed and restored from the app.

## Files

- `public/` – the website (open `index.html` through a server, not as a file)
- `public/js/core/` – data model, sync, merge, money calculations, notification text
- `netlify/functions/` – push, email and scheduled reminder endpoints
- `public/js/core/insights.js` – spending tips and goal plans
- `public/js/core/report.js`, `pdf.js` – the monthly PDF
- `tests/` – automated tests (`npm test`)

## Note on the original rules

The main "Expense Tracker Project Requirements" PDF (with the original account and savings rules) was not available when this was built. The app uses simple rules instead: the default accounts above, Personal/Shared/Home tags, and savings = income minus expenses. Accounts, categories and goals can all be edited in the app.