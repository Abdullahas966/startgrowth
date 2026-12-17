# Start Growth website

The official website of **Start Growth**, a Saudi market entry and growth advisory firm, part of Start Studio.
It is in English (the default) and Arabic (right to left), with light and dark themes.

It is a static site: plain HTML, CSS and JavaScript with no build step and no dependencies.

## Structure

```
index.html                 Page markup (all seven pages, shown one at a time)
assets/css/styles.css      All styles, including dark mode and Arabic (RTL)
assets/js/content.js       All text: Arabic strings, client list, page content in EN and AR
assets/js/main.js          Rendering, language and theme switching, page routing, interactions
assets/clients/            Client logos (see assets/clients/README.md for file names)
assets/brand/              Start Growth logo, wordmark and palm in SVG/PNG
favicon.svg, apple-touch-icon.png, og-image.png, site.webmanifest
robots.txt, sitemap.xml, 404.html, .nojekyll
```

Pages are addressed by hash: `#home`, `#services`, `#industries`, `#experience`, `#saudi`, `#about`, `#contact`.
Sections such as `#approach`, `#faq` and each service (`#market-intelligence`, …) link directly too.

## Editing

- **Text:** edit `assets/js/content.js`. English strings for page headings live in `index.html` (elements with `data-t`); their Arabic versions are in the `TA` object in `content.js` under the same key.
- **Clients:** add logo files to `assets/clients/` using the names in that folder's README. Edit names, Arabic names, sectors, or which 12 appear on the homepage (`feat`) in `CLIENTS`.
- **Colours and type:** the variables at the top of `assets/css/styles.css`.

## Run locally

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server 8080
```

## Deploy

Any static host works (GitHub Pages, Netlify, Vercel, Cloudflare Pages).

**GitHub Pages:** Settings → Pages → Deploy from a branch → `main` / root.
For the custom domain `growth.startstudio.sa`, add it under Pages → Custom domain (GitHub creates a `CNAME` file) and point a DNS `CNAME` record for `growth` to `<your-user>.github.io`.

## Before launch

- [ ] The contact form is a front end only. Connect it to a form service (for example Formspree, Basin or a HubSpot form) in the `form` submit handler in `assets/js/main.js`, then remove the "Website preview" note in the thank-you message (`ty3` in `index.html` and `content.js`).
- [ ] Add client logos to `assets/clients/`.
- [ ] Link the LinkedIn page and the Privacy Policy, Terms of Use and Cookie Policy pages in the footer.
- [ ] Confirm the official Arabic names of organizations in `CLIENTS`.
