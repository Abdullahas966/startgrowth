# Notes for the radar's instructions

The dashboard reads the radar's JSON report (`schema_version` 1.0) as it is.
Keep the current structure. These points make each day's file work best:

1. **Keep `opportunity_id` stable** for the same company across days (e.g. `sa:<domain>`).
   That is how the dashboard updates a company instead of adding it again.
2. **Put the address in `contact.email`** whenever a real one is found (a person or a
   business inbox, never a guessed pattern). Without it the company is added but
   cannot be sent until someone types an address in the dashboard.
3. **`recommendation.draft_subject_en` and `draft_body_en`** become the email as written.
   Plain text, blank lines between paragraphs, ending with a short sign-off. The dashboard
   adds the Start Growth signature under every email, so do not add a signature block or
   an unsubscribe line.
   For an Arabic email use `draft_subject_ar` / `draft_body_ar` instead.
4. **Suggested send time in `next_action_ar`.** Write the day, the date with the year, and the
   time in the recipient's city and in Riyadh, for example:
   `جاهز للجدولة — الثلاثاء 22 ديسمبر 2026 — تالين 09:45 ص / الرياض 10:45 ص — نافذة الاختبار: صباحية`
   or `Ready to schedule — Tuesday 22 Dec 2026 — Tallinn 09:45 AM / Riyadh 10:45 AM — test window Morning`.
   Pick a time inside 09:15–10:15 or 13:30–14:30 in the recipient's time. If the time is not
   certain, say so (e.g. "غير مؤكد"): the company then goes to the manual scheduling list.
5. Keep `send_messages: false`. Nothing is ever sent on import; every message is approved in the dashboard first.
6. Name the file `StartGrowth-Radar-YYYY-MM-DD.json` so the upload history is easy to read.

A flat CSV is also accepted (see `public/radar-template.csv`) if the radar ever
needs a simpler fallback.
