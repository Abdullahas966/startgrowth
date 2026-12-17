# Start Growth outreach dashboard

لوحة إدارة داخلية لقائمة الاستهداف: ترفع ملف الرادار اليومي، تراجع الشركات ورسائلها، وترسل الإيميل بضغطة زر.

An internal admin page for the outreach list: upload the radar's daily file, review each company and its message, and send the email with one click.

It is separate from the public website. It runs on Cloudflare Workers (free plan) with a D1 database (free), and sends through [Resend](https://resend.com) (free plan: 3,000 emails a month, 100 a day).

## What it does

- **Daily upload.** Drop the radar's JSON report (or a CSV). The file is checked first: new companies, updates to companies already in the list, companies without an email, incomplete rows and unsubscribed addresses are shown before anything is saved.
- **Target list.** Filter by status (new, sent, failed, skipped, replied), priority, file, or search. Open a row to see the radar's brief and edit the subject, body, email and internal notes before sending. Companies whose domain was already emailed are flagged.
- **Send.** One button per row, or select several and send them one after another. Each email goes from `FROM_EMAIL` with replies to `REPLY_TO`, as plain text and simple HTML, with a one-line unsubscribe link at the bottom and the `List-Unsubscribe` headers that Gmail and Outlook expect. A daily cap (`DAILY_LIMIT`) stops sending for the day.
- **Unsubscribe and suppression.** The link in each email opens a page with an unsubscribe button. Unsubscribed addresses, and any address added by hand, are never emailed again, even if the radar finds them later.
- **History and export.** Every upload is logged. The list exports to CSV.
- **Ready for automation.** `POST /api/import` also accepts `Authorization: Bearer <IMPORT_TOKEN>`, so a script or automation tool can push the radar's file every morning instead of a person uploading it.

## The file format

**The radar's own JSON report** (`schema_version` 1.0, with `opportunities`) is read as it is, no conversion:

- Each opportunity is keyed by `opportunity_id` (e.g. `sa:sensape.com`). Uploading a later report **updates** the company instead of adding it twice: score, priority, signal, sources and contact details are refreshed, while what you did here is kept (status, notes, a draft you edited, an email you typed in, send history). This follows the report's `import_policy` (`upsert`, `refresh_radar_fields_only`).
- `recommendation.draft_subject_en` / `draft_body_en` become the email. `next_action_ar`, the signal, the assessment (hypothesis, unknowns, buyer segments, score components), the sources and the suggested offer are shown on each company's page.
- A company with no `contact.email` is added but cannot be sent until you type an address; its contact page link is shown.
- Importing never sends anything (`send_messages: false`). Every send is a click.
- Each report's score and priority per company is kept in `radar_history`, to follow changes over time.

**Or a flat CSV / JSON list**, one row per company. Required columns: `company`, `email`, `subject`, `body`. Optional: `website`, `country`, `sector`, `contact_name`, `contact_role`, `linkedin`, `language` (`en`/`ar`), `score` (0 to 100), `priority`, `reason`, `next_action`, `source_url`. Header names are matched loosely (`Company Name`, `company`, `الشركة` all work). Templates: [`public/radar-template.csv`](public/radar-template.csv), [`public/radar-template.json`](public/radar-template.json).

Notes for the radar's instructions: [`RADAR_PROMPT.md`](RADAR_PROMPT.md).

## Set up (one time, about 20 minutes)

You need a Cloudflare account (the one that already holds the `startstudio.sa` DNS) and a Resend account.

1. **Resend: verify the domain.** In Resend → Domains → Add `startstudio.sa`. Resend lists a few DNS records (DKIM, SPF on a `send` subdomain, optional DMARC). Add them in Cloudflare DNS. They do not touch your existing mailbox. Then Resend → API Keys → create a key with *Sending access*.
2. **Install and sign in** (on any computer with Node.js 20+):
   ```
   cd outreach
   npm install
   npx wrangler login
   ```
3. **Create the database** and put the printed `database_id` into `wrangler.jsonc`:
   ```
   npx wrangler d1 create start-growth-outreach
   npm run db:remote
   ```
4. **Set the secrets** (each command asks for the value):
   ```
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET      # any long random string
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put IMPORT_TOKEN        # optional, for automation later
   ```
5. **Deploy:** `npm run deploy`.
6. **Address:** in Cloudflare → Workers → `start-growth-outreach` → Settings → Domains & Routes, add the custom domain `outreach.startstudio.sa` (or change `PUBLIC_URL` in `wrangler.jsonc` to the address you pick, then deploy again).
7. **Recommended extra lock:** Cloudflare Zero Trust → Access → add an application for `outreach.startstudio.sa/*` that only lets your email in (free for up to 50 users). Keep `/u/*` outside the Access rule so recipients can unsubscribe.

To try it without sending real email, set `DRY_RUN` to `"1"` in `wrangler.jsonc`: sends are recorded but nothing leaves.

## Run locally

```
cd outreach
npm install
cp .dev.vars.example .dev.vars      # set a password; DRY_RUN=1 is on
npm run db:local
npm run dev                         # http://localhost:8787
```

## Files

```
wrangler.jsonc              Worker, D1 and settings (no secrets here)
src/worker.js               API, import checks, sending, unsubscribe pages
migrations/0001_init.sql    Database tables
public/                     The dashboard (index.html, app.js, app.css) and file templates
RADAR_PROMPT.md             Format instructions for the ChatGPT radar
```

## Daily routine

1. Download the radar's file from ChatGPT.
2. Open the dashboard → **رفع ملف اليوم** → drop the file → check the preview → **إضافة للقائمة**.
3. In **قائمة الاستهداف**, open any message you want to adjust, then send one by one or select and send.
4. When someone replies, set their status to **ردّ** so the numbers stay accurate.
