# Notes for the radar's instructions

The dashboard reads the radar's JSON report (`schema_version` 1.0) as it is.
Keep the current structure. These points make each day's file work best:

1. **Keep `opportunity_id` stable** for the same company across days (e.g. `sa:<domain>`).
   That is how the dashboard updates a company instead of adding it again.
2. **Put the address in `contact.email`** whenever a real one is found (a person or a
   business inbox, never a guessed pattern). Without it the company is added but
   cannot be sent until someone types an address in the dashboard.
3. **`recommendation.draft_subject_en` and `draft_body_en`** become the email as written.
   Plain text, blank lines between paragraphs, signed. Do not add an unsubscribe line:
   the dashboard adds one at the bottom of every email.
   For an Arabic email use `draft_subject_ar` / `draft_body_ar` instead.
4. Keep `send_messages: false`. Nothing is ever sent on import; every send is a click.
5. Name the file `StartGrowth-Radar-YYYY-MM-DD.json` so the upload history is easy to read.

A flat CSV is also accepted (see `public/radar-template.csv`) if the radar ever
needs a simpler fallback.
