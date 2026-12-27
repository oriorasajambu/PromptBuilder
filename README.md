# PromptBuilder

Build Stable Diffusion prompts from reusable parts, copy or save them, and generate character prompt files in bulk from templates.

## Run locally

You need Node.js 24 and Docker.

```sh
npm install
cp .env.example .env
npm run db:up
npm run dev
```

Open http://localhost:5173. On the first start, the server prints a link in the terminal to create the admin password.
All settings are explained in [`.env.example`](.env.example).

After a change to `src/server/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle`. The server
applies it when it starts. A migration must also work with the previous version of the app, which can still be running or
come back: add first, and remove only in a later release.

To see the demo locally, run `npx vite --mode demo` and open http://localhost:5173/PromptBuilder/.

The tables and audit views are described in [`docs/database.md`](docs/database.md).

## Checks

| Command | What it checks |
|---|---|
| `npm run lint` | Code style and common mistakes |
| `npm run typecheck` | Types |
| `npm test` | Unit tests |
| `npm run test:api` | API with MariaDB (needs `npm run db:up`). Uses and empties the database `promptbuilder_test` |
| `npm run test:mail` | Real email through your SMTP provider to testmail.app (needs settings, see `.env.example`) |
| `npm run test:e2e` | Browser tests (needs the database, `npm run build` and `npm run build:demo`; run `npx playwright install chromium` once) |

## Content

The prompt parts come from a separate private repository, `characters`. To import them again:

```sh
npm run content:import -- ../characters
```

This rewrites `content/seed.json` and `public/images/backgrounds`. It stops if the cheat sheet has an
unknown format, or if an image has no entry in `content/image-crops.json`. The originals show
characters, so each entry must name a side strip that shows scenery only. Check new strips by eye.

## Branches

The demo runs only in the browser, so `rc` never tests the database. The shared tests in `tests/contract` make sure that the
demo and the server behave the same.

`dev` is for local work, `rc` is the demo on GitHub Pages, and `main` runs on blitz.cloud.
Changes move `dev` → `rc` → `main` through pull requests with merge commits.

To run it on blitz.cloud, follow [`docs/deploy.md`](docs/deploy.md) (in Indonesian).

The approved design is in [`handoff`](handoff).
