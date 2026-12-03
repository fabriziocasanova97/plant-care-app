# Plant Pal

A plant-care PWA built for one person: a friend of Fabrizio's with indoor plants in
Alexandria, VA. English only, no pets or kids at home. She uses the live app every day.

Live: https://fabriziocasanova97.github.io/plant-care-app/ (GitHub Pages, `gh-pages` branch)
Background: README.md, PLAN.md, NEXT.md (what's missing), FRIDAY.md (hand-over notes).

## Rule 1: never invent plant information

Every plant fact the app shows must be copied from a real, citable source and link back to
it. This covers care notes, toxicity, pests, and any suggested watering interval. If the
source says nothing about something, the app says so; it never fills the gap with a guess or
general knowledge. A mapping such as "Very Dry = every 14 days" counts as invented unless a
real source publishes that mapping.

- Care data: NC State Extension Gardener Plant Toolbox, scraped once by
  `scripts/fetch-ncsu.mjs` into `src/data/ncsu-houseplants.json` (426 houseplants, verbatim
  text, per-plant source URL). Read it through `src/data/ncsu.ts`.
- Photo ID: Pl@ntNet API (`src/plantnet.ts`). It identifies plants; it gives no care info.
- Any new source needs a link shown in the app and a line in Settings → "Where the
  information comes from".

## Rule 2: her data must survive every update

Plants, waterings, photos and settings live only on her phone, in IndexedDB (Dexie database
`plant-pal`, `src/db.ts`). There is no server and no backup.
- Schema changes go in a new `db.version(n)` with an upgrade function. Never edit an
  existing version, and never drop or rename a table or field she has data in.
- Never change her saved values (like a plant's interval) on her behalf. Offer the change
  and let her tap it.

## Rule 3: the Pl@ntNet key stays out of git

The key is in the gitignored `.env.local` as `VITE_PLANTNET_KEY` and gets built into the
bundle. Never commit it, print it, or paste it into docs. Before every commit, check that
no tracked file contains it. Pl@ntNet's "Authorized domains" must list
`https://fabriziocasanova97.github.io` (with https). Moving the key behind a server is
planned (NEXT.md).

## Keep it simple for her

Minimal, calm, very easy to use. One clear action per screen, plain words, no settings she
has to understand first. When unsure, leave a feature out.

## Commands

Use the local binaries; `npx` adds noise.

```bash
./node_modules/.bin/tsc -b                                     # type-check
./node_modules/.bin/vite build                                 # build to dist/
./node_modules/.bin/gh-pages -d dist -m "Deploy Plant Pal"     # deploy (live in ~1 min)
./node_modules/.bin/vite --port 5173 --strictPort              # dev server
```

After deploying, confirm the new bundle is live by checking that the new
`assets/index-*.js` name appears in the live page's HTML.

## Code map

- `src/App.tsx`: routes (home, add, plant, settings), history handling, setup link, toasts
- `src/screens/`: `Home`, `AddPlant` (photo → match → details), `PlantDetail`, `Settings`
- `src/db.ts`: tables, due-date math (`nextDue`, `effectiveInterval`), winter mode
- `src/components/CareInfo.tsx`: renders NC State notes with source links
- `src/ics.ts`: calendar reminders (.ics); `src/setup.ts`: setup link; `src/samples.ts`: test plants

## Known gaps

- Only 16 of 426 NC State profiles state a watering frequency (`src/data/watering-sourced.json`,
  checked by `scripts/check-watering.mjs`); 2 of those are for part of the year only
  (`seasonOnly`), so 14 suggest a number. Every other plant starts at 7 days, labelled as a
  starting point, not advice.
- Winter mode changes only plants with NC State's winter number (`winterIntervalDays`). Others
  keep their interval; there is no percentage stretch (the old `winterExtra` setting is unused).
- Push reminders: `worker/` is a Cloudflare Worker (plant-pal-reminders.fabriziocasanova97.workers.dev)
  holding each phone's push subscription, plant names and next due dates in KV; an hourly cron
  sends one notification at the phone's reminder hour. Deploy it from `worker/` with
  `CLOUDFLARE_API_TOKEN` taken from the root `.env.local` (saved there as `CLOUDEFLARE_API_TOKEN`).
  The VAPID private key is a Cloudflare secret and is in the gitignored `worker/.dev.vars`; never commit it.
- Backups are manual (Settings → Backup, plus a monthly reminder on Home); nothing leaves the phone on its own.
