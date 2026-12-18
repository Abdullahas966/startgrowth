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

- **Daily upload.** Drop the radar's JSON report (or a CSV). The file is checked first: new companies, updates to companies already in the list, companies without an email, incomplete rows and unsubscribed addresses are shown before anything is saved.
- **Target list.** Filter by status (new, sent, failed, skipped, replied), priority, file, or search. Open a row to see the radar's brief and edit the subject, body, email and internal notes before sending. Companies whose domain was already emailed are flagged.
- **Send.** One button per row, or select several and send them one after another. Each email goes from `FROM_EMAIL` with replies to `REPLY_TO`, as plain text and simple HTML, followed by the Start Growth signature (`assets/email/signature.html`). No unsubscribe footer by default, so it reads as a personal email (`UNSUBSCRIBE_LINK=1` turns it on). A daily cap (`DAILY_LIMIT`, Riyadh day) stops sending for the day.
- **Unsubscribe and suppression.** The link in each email opens a page with an unsubscribe button. Unsubscribed addresses, and any address added by hand, are never emailed again, even if the radar finds them later.
- **History and export.** Every upload is logged. The list exports to CSV.
- **Ready for automation.** `POST /api/import` also accepts `Authorization: Bearer <IMPORT_TOKEN>`, so a script can push the radar's file every morning instead of a person uploading it.

## The file format

**The radar's own JSON report** (`schema_version` 1.0, with `opportunities`) is read as it is:

- Each opportunity is keyed by `opportunity_id` (e.g. `sa:sensape.com`). A later report **updates** the company instead of adding it twice: score, priority, signal, sources and contact details are refreshed, while what you did here is kept (status, notes, a draft you edited, an email you typed in, send history). This follows the report's `import_policy`.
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
| `DAILY_LIMIT` | no | default `40` |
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
2. Open `/admin` → **رفع ملف اليوم** → drop the file → check the preview → confirm.
3. In **قائمة الاستهداف**, open any message you want to adjust, then send one by one or select and send.
4. When someone replies, set their status to **ردّ**.
