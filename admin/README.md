# Start Growth outreach dashboard (/admin)

لوحة إدارة داخلية لقائمة الاستهداف على `/admin`: ترفع ملف الرادار اليومي، تراجع الشركات ورسائلها، وترسل الإيميل بضغطة زر. الدخول بالإيميل وكلمة المرور.

An internal admin page at `/admin` on the Start Growth site: upload the radar's daily file, review each company and its message, and send the email with one click. Sign in with email and password.

It is hosted on **Vercel** with the rest of the site:

- `admin/` the dashboard (static: `index.html`, `app.js`, `app.css`)
- `api/handler.js` one Vercel Function that answers `/api/*` and `/u/*` (unsubscribe links), see `vercel.json`
- `lib/outreach.js` the API, import checks, sending and unsubscribe pages; `lib/db.js` and `lib/schema.js` the database
- Database: **Neon Postgres** from the Vercel Marketplace (free plan). Tables are created automatically on the first request.
- Email: sent from the **Zoho Mail** mailbox over SMTP (`SMTP_USER` / `SMTP_PASS`), so emails go out from growth@startstudio.sa and appear in its Sent folder. [Resend](https://resend.com) still works as an alternative if the SMTP settings are empty.

## What it does

- **Import.** Drop the radar's JSON report (or a CSV). Several files a day are fine. The file is checked first and the result is shown as **new, updated, duplicate, excluded, incomplete**. Companies are matched by `opportunity_id` and by **web domain**, so the same company is never added twice. A known company gets its score, signal and sources refreshed, while its contact history, notes, edited message, stage and replies stay as they are. Every report (with its sources) is kept under **التقارير**. Importing never sends anything.
- **Opportunities.** Each one has a **pipeline stage** (discovered, approved, scheduled, sent, replied, meeting, proposal, won, do not contact) with a **timeline** of every change, a **contact-channel grade** (A founder or decision maker, B expansion or partnerships lead, C a team inbox, Watch), and an **expansion track** (global, regional, Saudi). Filter by stage, sector, country, score, grade, track and report.
- **Message editor.** Edit subject and body before approval. The radar's original draft is kept next to your edit (and can be restored). Preview the email with the signature, send a test to your own mailbox, approve one or many at once. The exact version that went out is stored.
- **Smart scheduling.** The suggested time in `next_action_ar` (e.g. "Tuesday 22 Dec 2026, Tallinn 09:45 AM / Riyadh 10:45 AM, test window Morning") becomes an editable appointment when the message is approved. Times are shown in the recipient's time and Riyadh time. Rules: the recipient's working days and public holidays (by country), two local windows **09:15 to 10:15** and **13:30 to 14:30**, sends split between the two windows, the daily limit. A suggestion that breaks a rule moves to the next valid slot; an unclear one (no date, no time, or a country with several time zones) goes to the **manual scheduling** list. Scheduled sends can be edited or cancelled, and all scheduled sending can be paused.
- **Replies.** Log replies by hand, apart from the send status: interested, not now, not interested, referral, auto reply, unsubscribe, bounced. An unsubscribe request (optionally the whole domain) goes on the suppression list.
- **Suppression list.** Block an email, a whole company domain, or a company by name. Adding one cancels everything scheduled for it. It is checked on import and on send, and nothing is ever re-enabled by itself. Column is the first entry.
- **Road to 100.** Progress to the first 100 initial emails, starting from the confirmed numbers before the dashboard (32 sent, 1 negative reply, 1 unsubscribe; editable). Follow-ups, tests and unsent opportunities don't count.
- **Analytics.** Reply rate by sector, country, email grade, send window, weekday, radar score and expansion track, and the funnel message, reply, meeting, proposal, client. Built from actual sends and logged replies only.
- **Automation.** `POST /api/import` accepts `Authorization: Bearer <IMPORT_TOKEN>`; `GET /api/cron/send` with `Authorization: Bearer <CRON_SECRET>` sends what is due.

## Scheduled sending

Scheduled messages go out only when something calls `GET /api/cron/send` with `Authorization: Bearer <CRON_SECRET>` while their window is open. The windows are an hour long, so the caller must run **every 5 minutes, on time**. Neither of the free built-in options does that: Vercel Hobby cron jobs run once a day, and GitHub Actions schedules run late (in practice every 4 to 7 hours in this repo), so a send that misses its window is moved to the next slot again and again.

Use a free external scheduler such as [cron-job.org](https://cron-job.org):

1. Make a long random string and add it in Vercel as `CRON_SECRET`, then Redeploy.
2. On cron-job.org, create a job: URL `https://growth.startstudio.sa/api/cron/send`, every 5 minutes, request method GET. Under **Advanced → Headers** add `Authorization` with the value `Bearer <CRON_SECRET>`.
3. Run it once with **Test run**: the answer should be JSON (`{"at":…,"sent":…}`). A 401 means the secret differs from Vercel's.

The **الجدولة** tab shows when the automatic scheduler last called in, and the dashboard warns when it has been quiet for more than 30 minutes while messages are scheduled. The **تشغيل الإرسال المستحق الآن** button runs the same check by hand; it does not count as the automatic scheduler. On Vercel Pro, a Vercel Cron Job every 5 minutes calling the same path works too. The GitHub Actions workflow (`.github/workflows/outreach-scheduler.yml`) stays as a backup and needs the repo secrets `OUTREACH_URL` and `CRON_SECRET`.

## The file format

**The radar's own JSON report** (`schema_version` 1.0, with `opportunities`) is read as it is:

- Each opportunity is keyed by `opportunity_id` (e.g. `sa:sensape.com`) and by its domain. A later report **updates** the company instead of adding it twice: score, priority, signal, sources and contact details are refreshed, while what you did here is kept (stage, notes, a draft you edited, an email you typed in, replies, send history). This follows the report's `import_policy`.
- The suggested send time is read from `recommendation.next_action_ar`. Optional extra fields are used when present, without being required: `recommendation.send_at` (ISO time), `recommendation.send_window`, `contact.timezone`, `contact.email_grade`, `expansion_track`.
- `recommendation.draft_subject_en` / `draft_body_en` become the email. `next_action_ar`, the signal, the assessment, the sources and the suggested offer are shown on each company's page.
- A company with no `contact.email` is added but cannot be sent until you type an address.
- Importing never sends anything. Every send is a click.
- Each report's score and priority per company is kept in `radar_history`.

**Or a flat CSV / JSON list**, one row per company. Required: `company`, `email`, `subject`, `body`. Optional: `website`, `country`, `sector`, `contact_name`, `contact_role`, `linkedin`, `language`, `score`, `priority`, `reason`, `next_action`, `source_url`. Templates: [`radar-template.csv`](radar-template.csv), [`radar-template.json`](radar-template.json). Notes for the radar: [`RADAR_PROMPT.md`](RADAR_PROMPT.md).

## Settings (Vercel → Project → Settings → Environment Variables)

| Name | Required | Value |
| --- | --- | --- |
| `ADMIN_EMAIL` | yes | your email, used to sign in |
| `ADMIN_PASSWORD` | yes | a strong password |
| `SESSION_SECRET` | yes | a long random string (signs logins and unsubscribe links) |
| `DATABASE_URL` | yes | added for you by the Neon integration |
| `SMTP_USER` | to send | the Zoho mailbox, e.g. `growth@startstudio.sa` |
| `SMTP_PASS` | to send | a Zoho **app password** for that mailbox (not the normal password) |
| `SMTP_HOST` | no | default `smtppro.zoho.com`; copy the exact host from Zoho Mail → Settings → Mail Accounts → SMTP (it differs by data center) |
| `SMTP_PORT` | no | default `465` (SSL); `587` for STARTTLS |
| `RESEND_API_KEY` | no | only if sending through Resend instead of Zoho |
| `FROM_EMAIL` | no | default `Start Growth <SMTP_USER>`; with Zoho it must be the mailbox itself or one of its aliases |
| `REPLY_TO` | no | default `SMTP_USER` |
| `DAILY_LIMIT` | no | default `40`; can also be changed in the dashboard (تبويب الجدولة) |
| `CRON_SECRET` | for scheduling | a long random string; the scheduler sends it to `/api/cron/send` |
| `TEST_EMAIL` | no | where "send a test" goes; default `REPLY_TO` |
| `UNSUBSCRIBE_LINK` | no | `1` adds an unsubscribe line and List-Unsubscribe headers (off by default so emails read as personal; replies like "not interested" can be added to the stop list by hand) |
| `SIGNATURE` | no | `off` sends without the signature; by default the site's `assets/email/signature.html` is added under every email |
| `SIGNATURE_URL` | no | another address for the signature HTML |
| `DRY_RUN` | no | `1` records sends without emailing anyone |
| `ADMIN_USERS` | no | more admins: `email:password,email:password` |
| `IMPORT_TOKEN` | no | for automated imports later |
| `PUBLIC_URL` | no | site address for unsubscribe links; default is the address in use |

Changing a variable takes effect on the next deployment (Deployments → Redeploy).

## Set up (one time)

1. **Vercel:** Add New → Project → import `Abdullahas966/startgrowth`. Framework preset *Other*, no build command, output directory left empty (the repo root). Deploy.
2. **Database:** in the project → Storage → Create → *Neon* (free). Connect it to the project; it adds `DATABASE_URL`.
3. **Variables:** add `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET` (and `DRY_RUN=1` for a first test), then Redeploy. Open `<project>.vercel.app/admin` and sign in.
4. **Email (Zoho):**
   - Zoho Mail → Settings → Mail Accounts → the mailbox → make sure **IMAP/SMTP access** is on, and note the SMTP host shown there.
   - Zoho Accounts (accounts.zoho.com or your data center's address) → Security → **App Passwords** → generate one named "Start Growth admin".
   - In Vercel add `SMTP_USER`, `SMTP_PASS` and, if the host is not `smtppro.zoho.com`, `SMTP_HOST`. Remove `DRY_RUN`, Redeploy.
   - Check that startstudio.sa has Zoho's SPF and DKIM records in Cloudflare (Zoho Admin Console → Domains → Email configuration), so emails land in the inbox.
   - Zoho limits external sending per hour (50 to 500, by reputation) and does not allow bulk mailing; the dashboard sends one email at a time with a daily cap (`DAILY_LIMIT`, 40 by default). Raise it slowly.
5. **Domain:** Vercel → Settings → Domains → add `growth.startstudio.sa`. In Cloudflare DNS change the `growth` CNAME from `abdullahas966.github.io` to the target Vercel shows (DNS only, grey cloud). Then turn off GitHub Pages in the repo settings.

## Run locally

```
npm install
npm run dev        # http://localhost:3000/admin  (admin@example.com / change-me)
```

Local runs use an in-memory database and `DRY_RUN`, so nothing is kept or emailed. Put other settings in `.env.local` (see `.env.example`).

## Daily routine

1. Download the radar's file from ChatGPT.
2. Open `/admin` → **رفع ملف** → drop the file → check the result (new, updated, duplicate, excluded) → import.
3. In **الفرص → جاهزة للاعتماد**, open each message, adjust it if needed, preview it, then approve (one by one or select several). Messages with a clear radar time are scheduled at once; the rest wait in **الجدولة → تحتاج جدولة يدوية**.
4. The scheduler sends them in the recipient's morning or early-afternoon window. Pause everything from **الجدولة** at any time.
5. When someone replies, open them and log the reply with its type. An unsubscribe request goes on the suppression list.
6. Follow progress in **حملة الـ100**.
