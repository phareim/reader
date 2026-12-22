# AGENTS.md

Guidance for coding agents (Claude Code, Codex, OpenCode) working in this repository.

## Project Overview

**The Reader** — a calm, self-hosted RSS reader built with Nuxt 4, Vue 3, and Cloudflare (Workers + D1 + R2). The entrance is a swipeable **card deck** (or toggleable responsive **grid**) of unread articles; supporting rooms are **Found**, **Shelf** (saved articles), **Sources**, **Highlights**, **Good reads**, **Discover**, and **Search**. Styled in the **Juice dark editorial design system** (`#0c0b0d` dark canvas, `Inter` UI + `Roboto` 300 long-form reading typography, `#d4f851` lime accent, persistent desktop sidebar + mobile drawer and bottom bar). Deployed at `reader.phareim.no`.

## Where Reader sits

The reading surface (feeds, saved articles, highlights, Found) and the login every `*.phareim.no` app checks.

| In | What |
|---|---|
| inbox (`~/chat/inbox`) | article links into Found, `POST /api/ingest` |
| collector scripts on Sleeper | sources, and the sleeper-articles mirror for digests and shares (`scripts/`) |
| email worker (`email-worker/`) | mail to reader@phareim.no into Found |
| workbook | «Legg i Reader» (`POST /api/articles/manual`, then `fetch-fulltext`) |

| Out | What |
|---|---|
| SFL | a highlight becomes a quote, an elevated article a page (`server/utils/sfl.ts`) |
| Taste | each highlight mirrored as a quote item (`server/utils/taste.ts`) |
| reader-tts | the Listen button (`tts/`) |

| Read by | What |
|---|---|
| every app behind the login | a read of `session` and `User`, and the `session_token` cookie on `.phareim.no`; those two tables and the cookie are a contract with about twenty apps |
| auth.phareim.no | service binding to the four auth routes |
| the workbook | `session`, `User` (incl. `mcp_token`) and the read routes |
| the stats collector | D1 through Cloudflare's API |

| Redundant when | |
|---|---|
| the login | never, without a replacement |
| the reading part | if RSS is no longer wanted |

## Where things are documented

This file is the **map**. Detailed docs live next to the code they describe, so they
load only when you are actually working there.

| You are working on | Read |
|---|---|
| Server code: D1/R2, auth and parsing traps, and the map to its docs (routes, auth, full-text, linked sources) | [`server/AGENTS.md`](server/AGENTS.md) |
| Design system, sidebar, primitives, card deck, grid, reader chrome | [`components/AGENTS.md`](components/AGENTS.md) |
| The four rooms, the reader, keyboard shortcuts | [`pages/AGENTS.md`](pages/AGENTS.md) |
| Pure logic: gestures, pagination, sanitization, chunking | [`utils/AGENTS.md`](utils/AGENTS.md) |
| Sleeper-side collectors, systemd timers, candidate miners | [`scripts/AGENTS.md`](scripts/AGENTS.md) |
| Writing or fixing a test | [`__tests__/AGENTS.md`](__tests__/AGENTS.md) |
| Composables (global state vs per-instance surfaces) | [`composables/AGENTS.md`](composables/AGENTS.md) |
| The state model + D1 schema | [`docs/architecture/state-model.md`](docs/architecture/state-model.md) |
| SFL, taste-maker, read-aloud | [`docs/architecture/integrations.md`](docs/architecture/integrations.md) |
| MCP server for Claude Desktop | [`docs/architecture/mcp-server.md`](docs/architecture/mcp-server.md) |
| Adding a per-feed rig | the **`feed-rigs`** skill (`.claude/skills/feed-rigs/`) |

Design + feature specs: [`docs/found-feed.md`](docs/found-feed.md),
[`docs/found-feed-ai-digest.md`](docs/found-feed-ai-digest.md),
[`docs/email-ingest.md`](docs/email-ingest.md), `docs/superpowers/{specs,plans}/`.

**When you change a subsystem, update the doc beside it** — not this file. This file
only changes when a whole area is added, moved, or removed.

## Development Commands

```bash
# Start development server (runs on http://localhost:3000 or 3001 if 3000 is taken)
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# MCP server for Claude Desktop
npm run mcp

# Tests — CI runs them before every deploy
npm run test
```

Test commands (single file, single test, watch, coverage), the suite layout and
the Jest toolchain gotchas (the `motion-v` mock, the `linkedom/worker` mapping)
are in [`__tests__/AGENTS.md`](__tests__/AGENTS.md).

## Tech Stack

- **Frontend**: Nuxt 4 (Vue 3) with auto-imported components and composables
- **Styling**: Tailwind CSS themed by `assets/css/juice.css` + `config/tufte.preset.cjs` (Juice dark `#0c0b0d` + `#d4f851` lime, `Inter` + `Roboto`), `@tailwindcss/typography` for reader prose
- **Animation**: `motion-v` (Motion for Vue) — drag physics, springs, and flings on the card deck
- **Backend**: Nitro server routes (REST-style API)
- **Database**: Cloudflare D1 (binding `DB`)
- **Storage**: Cloudflare R2 for article content (binding `ARTICLE_BUCKET`)
- **Auth**: Email/password with PBKDF2 hashing + cookie sessions (zero deps)
- **Feed Parsing**: `@extractus/feed-extractor` for RSS/Atom feeds (NOT rss-parser — that name is historical)
- **Content Sanitization**: isomorphic-dompurify via `utils/processArticleContent.ts`
- **Knowledge pipeline**: swipe-up "elevate" sends an article into the SFL idea tracker (see [`docs/architecture/integrations.md`](docs/architecture/integrations.md))

## Legacy image URLs

The Worker has no LLM keys and no `AI` binding. Old article rows may carry Unsplash filler image URLs — `utils/cardData.ts` (`cardImageUrl`) filters them client-side; never show them. Full-text fetch replaces filler or missing `image_url` with the page's og:image (see [`docs/architecture/fulltext.md`](docs/architecture/fulltext.md)).

## Environment Variables

No auth-specific env vars required — sessions use the D1 database directly. Copy `.env.example` → `.env.local`.

```bash
# Feed parsing (optional)
FETCH_TIMEOUT=30000
MAX_ARTICLES_PER_FEED=200

# SFL elevate (swipe-up). Fails soft (503 + toast) if unset.
NUXT_SFL_API_URL="https://sfl-api.aiwdm.workers.dev"
NUXT_SFL_API_KEY="..."

# Read aloud (the "Listen" button). Fails soft (503 + toast) if unset.
NUXT_TTS_API_URL="https://sleeper.phareim.no/reader-tts"
NUXT_TTS_API_KEY="..."

# Sign-up gate: required invite code (sign-up is closed while unset)
NUXT_INVITE_CODE="..."

# Highlight → taste-maker mirror. Fails soft (silently skipped) if unset.
NUXT_TASTE_API_URL="https://taste.phareim.no"
NUXT_TASTE_INGEST_KEY="..."

# Personal integrations (SFL elevate, highlight mirrors) — comma list.
# Read-aloud is open to every signed-in user.
NUXT_PERSONAL_EMAILS="phareim@gmail.com"

# Cron routes: Bearer key for every POST /api/internal/* except email-ingest
# (sync-stale, sync-sources, rest-faded, score-interest, discover-crawl, backfill-*)
NUXT_CRON_KEY="..."

# Email ingest: Bearer key for POST /api/internal/email-ingest — must equal
# EMAIL_INGEST_KEY on the reader-email Worker (email-worker/). A copy lives
# in ~/.config/reader/env as READER_EMAIL_INGEST_KEY.
NUXT_EMAIL_INGEST_KEY="..."

# Email ingest: account receiving mail from unregistered (but SPF/DKIM-
# authenticated) senders — direct newsletter subscriptions. Unset ⇒ bounce.
NUXT_EMAIL_DEFAULT_ACCOUNT="phareim@gmail.com"

# Linked sources (Sources page) + Worker-side Found syncs. Each pair fails
# soft (that source's row is hidden) while unset; HN needs no credentials.
# Redirect URIs https://<host>/api/auth/{x,reddit}/callback must be
# registered on the respective apps.
NUXT_X_CLIENT_ID="..."
NUXT_X_CLIENT_SECRET="..."
NUXT_REDDIT_CLIENT_ID="..."
NUXT_REDDIT_CLIENT_SECRET="..."

# TypeSafe Jev interest scoring (server/utils/interest.ts) — gently boosts
# deck ordering. Unset ⇒ scoring fails soft, articles stay unscored.
NUXT_TYPESAFE_API_KEY="..."

# Optional GitHub PAT for Worker-side GitHub stars sync (raises 60 → 5,000 req/h)
NUXT_GITHUB_TOKEN="..."
```

In production, `NUXT_SFL_API_URL`, `NUXT_TASTE_API_URL`, `NUXT_TTS_API_URL`, `NUXT_PERSONAL_EMAILS`, `NUXT_EMAIL_DEFAULT_ACCOUNT`, and `NUXT_X_CLIENT_ID` are set in `wrangler.toml` `[vars]` (`NUXT_REDDIT_CLIENT_ID` is there commented out, so Reddit's row is hidden); `NUXT_SFL_API_KEY`, `NUXT_TASTE_INGEST_KEY`, `NUXT_TTS_API_KEY`, `NUXT_INVITE_CODE`, `NUXT_CRON_KEY`, `NUXT_EMAIL_INGEST_KEY`, `NUXT_X_CLIENT_SECRET`, `NUXT_REDDIT_CLIENT_SECRET`, and `NUXT_TYPESAFE_API_KEY` are Worker secrets (`wrangler secret put …`).

## Deployment

Deployed as a Cloudflare Worker (SSR via Nitro `cloudflare-module` preset) at `reader.phareim.no`. Config in `wrangler.toml` — bindings: `DB` (D1 `reader-service`, `migrations_dir = "database/migrations"`), `ARTICLE_BUCKET` (R2 `reader-articles`), `IMAGES` (Cloudflare Images — the `/api/img` resizing proxy, see [`docs/architecture/image-proxy.md`](docs/architecture/image-proxy.md)). CI in `.github/workflows/deploy.yml` runs **`npm test`** (the gate — a red suite ships nothing, not even the migrations), then `npm run build`, then **`wrangler d1 migrations apply reader-service --remote`**, then `wrangler deploy` on every push to `main` (needs `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` secrets). **Schema changes = a new numbered file in `database/migrations/`** (keep the `NNN-name.sql` convention; also mirror the change into `database/d1-schema.sql` for fresh installs) — commit it and CI applies it before the Worker ships. Applied migrations are tracked in the `d1_migrations` table (`wrangler d1 migrations list reader-service --remote` shows what's pending); migrations 003–018 were applied by hand and backfilled into it, so never re-apply those by hand. Local dev DB: `wrangler d1 migrations apply reader-service --local`.

Each secret above gates one feature; without it that feature fails soft (503, or its row hidden) and everything else works. Sources: the SFL API key for `NUXT_SFL_API_KEY`, `READER_TTS_KEY` from `~/.config/reader-tts/env` on Sleeper for `NUXT_TTS_API_KEY`.

**PWA / service worker** (`@vite-pwa/nuxt` in `nuxt.config.ts`, prompt-mode updates): **`navigateFallback` must stay `null`** (a fallback serves the home shell for every deep link and Nuxt renders the home deck), and the precached `'/'` shell keeps its **per-build revision** — never `revision: null` (the app boots a stale shell pointing at purged chunks and goes dead). Navigation caching, API caching and recovering a stuck device: [`docs/architecture/pwa.md`](docs/architecture/pwa.md).

## Dependency pins (read before touching package.json)

Four constraints are load-bearing and **not** obvious from the manifest. A plain
`npm update` will re-break every one of them, so re-read this before accepting a
Dependabot PR or running an update.

- **`brace-expansion: ^5.0.8` + `minimatch: ^10.2.5` (overrides, together).**
  brace-expansion 5.x is a breaking API change shipped without a major signal to
  consumers — 2.x was `module.exports = expand`, 5.x is `{ expand, … }` with **no
  default**. Only `minimatch >= 10.2.0` speaks the new shape. Bumping
  brace-expansion alone does not fail the build: it degrades to
  `An error occurred when globbing for files` in a warning, and the **workbox
  precache silently drops from 57 entries to 4** — shipping a service worker that
  precaches nothing. Always check the `precache N entries` line in build output
  after touching either.
- **`linkedom: 0.18.12` (exact).** 0.18.13 moved its `css-select` dep from `^5.1.0`
  to `^7.0.0` in a *patch* release; css-select 7 is ESM-only, which breaks
  linkedom's own CJS build — the one `jest.config.js` maps `linkedom/worker` to.
  Both extraction suites fail to parse. Unpin only together with a Jest ESM story.
- **`typescript: ^5.9.3` (devDependency).** Declared so the toolchain is
  deterministic: an undeclared version drifts, and 6.0's `rootDir`
  enforcement fails every suite at once (`TS5011`).
- **`@hono/node-server: ^2.0.11` (override).** Patches a path-traversal advisory
  that the current `@modelcontextprotocol/sdk` still ships un-fixed. Not reachable
  here — our MCP server is `StdioServerTransport` only, and the flaw is Windows
  `serve-static` — but the override is free and clears the alert.

**Jest is held at 29** because `@vue/vue3-jest@29.2.6` hard-pins `jest: 29.x` and
`babel-jest: 29.x` in its peers, and it is the newest release (no 30.x exists). It
transforms every SFC component test, so Jest 30 needs that resolved upstream first.

## Coding Style

2-space indentation, TypeScript everywhere Nuxt allows (`<script setup lang="ts">`).
Vue components are PascalCase, composables use the `useX` prefix, and server handlers
carry the HTTP verb as a suffix (`feeds/[id].post.ts`). Prefer the Tufte token
utilities from `tailwind.config.js` over ad-hoc CSS, and small focused files over
large multi-purpose ones. Never commit secrets — copy `.env.example` → `.env.local`.

Commit subjects are short, present-tense, and describe the behaviour change
("Fix BottomBar detaching during fast scrolls on the list rooms"). Keep a schema
change and its migration in one commit.

## Common Development Patterns

**Adding a new composable**: Create in `composables/` (auto-imported). Global state vs per-instance surfaces: [`composables/AGENTS.md`](composables/AGENTS.md).

**Adding a new API route**: Create in `server/api/` following the existing pattern. Use `defineEventHandler`, `getAuthenticatedUser`, and return typed responses.

**Adding a new component**: Create in `components/` or subdirectory. Will be auto-imported (`components/tufte/` without prefix). Use `<script setup>` with TypeScript. Compose the Tufte primitives rather than re-inventing labels/buttons/rules.

**Modifying database schema**: add a numbered `database/migrations/NNN-name.sql`, mirror it into `database/d1-schema.sql`, and let CI apply it (see Deployment). Never run the schema file against the remote DB.

