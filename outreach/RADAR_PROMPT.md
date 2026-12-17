# Radar output format (paste into the ChatGPT task)

Add the block below to the end of the radar's daily instructions in ChatGPT.
It makes the radar return a file that the dashboard reads without any editing.

---

At the end of every run, give me a downloadable CSV file named `radar-YYYY-MM-DD.csv`
(today's date), UTF-8, comma separated, with a header row and exactly these columns,
in this order:

company,website,country,sector,contact_name,contact_role,email,linkedin,language,score,reason,source_url,subject,body

Rules:
- One row per company. Only include a company if you found a real, specific email
  address for a person or for a business inbox (not a guessed pattern). If there is
  no email, leave the company out.
- `website`: the company's main site, with https://.
- `language`: `en` or `ar`, the language the email is written in.
- `score`: 0 to 100, how good a fit the company is for Saudi market entry now.
- `reason`: one sentence on why now (the signal you found).
- `source_url`: the link where you found that signal.
- `subject`: the email subject, under 70 characters, no emojis.
- `body`: the full email, ready to send, signed by Abdullah, Start Growth.
  Use plain text with blank lines between paragraphs. Do not add an unsubscribe
  line; the system adds it.
- Put any field that contains commas, quotes or line breaks inside double quotes,
  and double any quote inside it ("").
- Do not repeat a company you have already sent in an earlier run.

If you cannot attach a file, print the same CSV inside one code block instead,
with nothing else in it.
