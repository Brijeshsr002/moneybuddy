# Money Buddies

A shared expense tracker for Koshika and Brijesh. It is a website you can install on your phone as an app (a PWA). There is no Android APK.

- **Shared data:** one private database (Upstash Redis) that both of you reach with a family passcode and your own PIN.
- **Fuel:** each person has their own vehicles. Log a fill, see the mileage, and open the entry in WhatsApp ready to send.
- **Month balance:** enter what you had in UPI and cash when the month began. The app adds income, takes off spending, and carries the closing balance to the next month.
- **Device copy:** each phone keeps a saved copy in IndexedDB so the app opens fast. When that copy is not fresh, the app says so at the top.
- **Alerts:** when one of you saves a payment, the other gets an in-app notification (badge and list). With the push server set up, they also get a phone notification when the app is closed.

## 1. Test it on this computer

```
cd C:\Users\Admin\money-buddies-vercel
npm install
npm run dev
```

Open http://localhost:5173, then choose **Start demo as Koshika**. Demo data stays in this browser only. Run the automated tests with `npm test`.

## 2. Host it on Vercel

1. Put this folder on Vercel. Either push it to GitHub and choose **Add New > Project** in Vercel, or run `npx vercel` in this folder. Keep the settings Vercel shows; `vercel.json` already has them.
2. In the Vercel project, open **Storage**, add **Upstash Redis** from the Marketplace (choose the free plan) and connect it to this project. Vercel adds the database settings itself.
3. In **Settings > Environment Variables**, add:

| Name | Value |
|---|---|
| `FAMILY_PASSCODE` | a passphrase only the two of you know, for example four random words |
| `CRON_SECRET` | any long random text. The daily reminders do not run without it |

4. Deploy again. New settings only work after a new deployment.
5. Open the site, enter the passcode, pick your name, choose your PIN (4 to 8 digits) and tap **Connect**. The other person does the same on their phone with their own PIN.

Never put the passcode or any key in the code or on GitHub.

### Move the data from the old Netlify app

1. Old app: **Data & backups > Download JSON backup**.
2. New app: connect first, then **More > Backup** > **Import / restore JSON** and pick that file.
3. Check that the balances match, then stop using the old address. The two apps do not share data.
4. On both phones, remove the old app, install the new one and turn alerts on again.

### Protection

Every request needs the passcode and the person's PIN. Both are checked on the server only, and PINs are stored as salted hashes. After 10 wrong tries in 15 minutes the device is blocked for 15 minutes. If both of you save at once, the second phone merges and saves again. The server keeps a copy from the start of each day for 30 days.

To change the passcode, change `FAMILY_PASSCODE` in Vercel and deploy again.

Forgot a PIN? In the Upstash console, delete the key `mb:data:pin/me` (Koshika) or `mb:data:pin/brijesh` (Brijesh). That person connects again and picks a new PIN. Their data is not touched.

## 2b. Or use Google Drive instead (about 15 minutes)

1. Go to https://console.cloud.google.com and create a project, for example "Money Buddies".
2. Under **APIs & Services > Library**, enable **Google Drive API** and **Google Picker API**.
3. Under **OAuth consent screen**, choose **External**, give it a name and your email, and add the scopes `drive.file`, `openid` and `email`. Leave it in **Testing** and add both Gmail addresses (Koshika and Brijesh) as **Test users**.
4. Under **Credentials > Create credentials > OAuth client ID**, choose **Web application**. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173` (for testing)
   - your live site address, for example `https://your-project.vercel.app`
5. Under **Credentials > Create credentials > API key**, create a key. Restrict it to the **Google Picker API**, and to HTTP referrers for your site address and `localhost:5173`.
6. Copy the **project number** from the project settings (Cloud console > the project menu > Project settings).
7. Put the client ID, API key and project number into `public/config.js`. These are public identifiers, not secrets.

The app asks for `drive.file` only. That means it can see just the files it created, or files you choose in the Google file picker. It cannot see the rest of your Drive.

### First use

- **Koshika** (on one phone): Connection > Sign in with Google > pick "I am Koshika" > enter Brijesh's Gmail > **Create shared folder and file**. Google Drive emails Brijesh about the share.
- **Brijesh:** Connection > Sign in with Google > **Open the file shared with me** > pick `money-buddies-data.json` > choose "Brijesh".

## 3. Phone alerts, email and reminders (optional)

Add these in Vercel > Settings > Environment Variables, then deploy again.

**Phone alerts when the app is closed.** Run `npm run vapid` to make a key pair.

| Name | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | public key |
| `VAPID_PRIVATE_KEY` | private key, keep it secret |
| `VAPID_SUBJECT` | `mailto:` followed by your own email |

Then on each phone: Settings > **Turn on alerts** > Allow.

**Email alerts.** With Gmail, turn on 2-Step Verification and create an app password.

| Name | Value |
|---|---|
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | the sending Gmail address |
| `SMTP_PASS` | the app password |
| `MAIL_FROM` | optional |
| `APP_URL` | optional, the live address used for links in the mail |

If you use Google Drive instead of the database (2b), also add `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS` (both Gmail addresses, comma-separated).

**Daily jobs.** `vercel.json` starts two jobs. On the free Vercel plan a daily job can start at any time within its hour.

- Evening, between about 8:30 and 9:30 pm India time: reminder to add the day's expenses.
- Morning, between about 8:30 and 9:30 am India time: alert if someone did not close yesterday.

## 4. Install on the phone

- **Android (Chrome):** open the site > menu (three dots) > **Install app**.
- **iPhone (Safari):** Share > **Add to Home Screen**. Phone alerts need iOS 16.4 or later and only work from the Home Screen app.

## Features at a glance

- **Dashboard:** this month's savings, income and spending, per person and Together, quick add buttons.
- **Layout:** a sidebar on computers that folds to icons with the arrow button at its top, a top bar with greeting, search and profile, and a bottom bar on phones. Views for You, your partner, Together and Everyone.
- **Look:** light mode is clean white with blue. Dark mode is black with gold. The app follows the device unless you pick Light or Dark in Settings > Appearance. Saved per device. All styles are in `public/app.css`.
- **Monthly budget:** set the money for the month and how much goes to each category (food, travel, rent and so on). It repeats every month. You get an alert when a category reaches 80% and when it goes over. Money you do not split counts as savings. Each person sets their own; either of you can set Together. In the Together budget you can choose who looks after each category for the month (for example Brijesh looks after Food, Koshika looks after Travel). The choice carries forward to later months until you change it, and each person sees their jobs on their own budget.
- **Gifts:** put an amount in the Gifts line of your budget to set money aside for your partner. Ask your partner for something, with a product link and price. They can plan it, record that they bought it, and mark it given. Planning and buying do not alert the person who asked, and they keep seeing "Asked" until it is given. The purchase is saved as a normal Gifts expense with the note "Gift", so it still shows in the shared transaction list.
- **Repeat payments:** rent, bills, subscriptions and salary with the next due date. Record now adds the entry and moves the date forward.
- **Payment method:** UPI, card, cash and so on, on each entry, with a filter on History. The last one used is remembered.
- **CSV export:** History > Export CSV exports the filtered list (opens in Excel or Google Sheets).
- **Charts:** spending trend against last month, categories, income vs expenses by week, month, quarter or year, category detail with change, weekly bars, who spent, payment methods, day of the week, biggest expenses and a period table. "Filters & options" opens a panel to choose whose money, dates, grouping, comparison and which charts to show.
- **Apps & shops:** quick picks for Blinkit, Zepto, Swiggy, Zomato, Amazon, Flipkart, Uber and others on the expense form. Picking one fills the note and category. Charts shows an Apps & shops card, matched from the note.
- **Done for today:** the button is on Home. Tapping it closes the day and opens a summary of today: spent, earned, how it compares with your daily average, where the money went, both of you, and your last 7 days. A good day gets confetti. Each evening, add the day's expenses and tap Done for today. After closing, the app says whether today was under or over your daily share of the monthly budget (or profit or loss for the day if no budget is set). Both of you can see who has closed the day. After 8 pm an evening banner reminds you if you have not.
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
- `api/index.mjs`, `server/` – data, push, email and daily reminder code
- `public/js/core/fuel.js` – mileage, service reminders and the WhatsApp text
- `public/js/core/insights.js` – spending tips and goal plans
- `public/js/core/report.js`, `pdf.js` – the monthly PDF
- `tests/` – automated tests (`npm test`)

## Note on the original rules

The main "Expense Tracker Project Requirements" PDF (with the original account and savings rules) was not available when this was built. The app uses simple rules instead: the default accounts above, Personal/Shared/Home tags, and savings = income minus expenses. Accounts, categories and goals can all be edited in the app.