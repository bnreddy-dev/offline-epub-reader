# Contributing to Offline EPUB Reader

Thanks for helping make reading free and private for everyone. This is a
small, single-maintainer project, so clear, focused contributions are the
most valuable kind.

## What this app is

Offline EPUB Reader is a free, installable PWA that opens EPUB and PDF
books and reads them aloud — fully offline, with the book file never
leaving the reader's device. It is built for readers on low-end phones
with unreliable internet, with first-class support for Telugu, Hindi and
English.

Live app: https://bnreddy-dev.github.io/offline-epub-reader/

## Project principles (please keep these intact)

- **Offline first.** Core reading and listening must work with no network.
- **Private by design.** No accounts, no tracking, no analytics. Book
  files and reading data stay on the device.
- **Zero cost.** No paid services, no API keys in the client, no backend
  requirement for core features.
- **Lightweight.** It must stay fast on low-end Android phones. Prefer
  small, dependency-free changes over new libraries.
- **Accessible.** Large text, high contrast, keyboard support and clear
  labels are features, not afterthoughts.

## How the project is built

The shipped app is a single `index.html`, assembled by `build.py` from
sources in `src/` plus vendored libraries in `vendor/`:

- `src/app.html` — markup
- `src/app.css` — styles
- `src/app.js` — all application logic (including the `I18N` UI strings)
- `sw.js` — service worker (offline caching)
- `build.py` — inlines everything into `index.html`

**Edit the files in `src/` (and `sw.js`), never `index.html` directly.**
After editing, regenerate the shipped file:

```bash
python3 build.py
```

Commit both your `src/` changes and the regenerated `index.html`.

## Running it locally

Any static file server works:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Service workers require `localhost` or HTTPS, so use the local server
above rather than opening the file directly when testing offline
behaviour.

## Testing checklist for pull requests

Please run through the parts your change touches:

- [ ] `python3 build.py` succeeds and `index.html` is regenerated
- [ ] An EPUB opens and paginates correctly
- [ ] A PDF opens and paginates correctly
- [ ] Read-aloud plays, pauses and resumes (try Telugu, Hindi and English text)
- [ ] Bookmarks, highlights and "continue reading" survive a reload
- [ ] Reloading with the network off still opens the app (service worker)
- [ ] Layout works at a narrow mobile width (~360px) and on desktop
- [ ] Keyboard: Space plays/pauses, arrow keys turn pages, `B` bookmarks,
      `M` opens the mood menu, Escape closes sheets / exits focus mode
- [ ] UI language switch (English / Telugu / Hindi) shows no missing strings

## Translations

UI strings live in the `I18N` object near the top of `src/app.js`
(`en`, `te`, `hi`). Native-speaker polish is especially welcome:

- Keep every key present in all three languages — missing keys fall back
  to English, which is a bug, not a feature.
- Prefer natural, everyday wording over literal translations.
- Telugu text must never be split into per-letter spans (it breaks
  conjuncts) — the code already avoids this; please keep it that way.

## Pull requests

- One topic per PR; small PRs get reviewed and merged faster.
- Describe what changed, why, and how you tested it (the checklist above).
- Include a screenshot or short recording for visible UI changes.
- Match the existing code style: plain JavaScript, no build tooling
  beyond `build.py`, comments that explain *why*.

## Issues

- **Bugs:** include your browser and device, the file type (EPUB/PDF),
  the book's language, and the steps to reproduce. Please do **not**
  attach copyrighted book files — a tiny sample you created yourself is
  perfect for reproducing parsing problems.
- **Features:** explain the reader problem first, then the idea. Changes
  that need a server or a paid API are out of scope for the core app.
- New here? Look for issues labelled **good first issue**.

## Questions

Open an issue with the `question` label, or reach the maintainer through
the links on the GitHub profile. Thank you for contributing!
