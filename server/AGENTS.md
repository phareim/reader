# Server (Nitro API + server utils)

Nitro server routes on the Cloudflare Workers runtime. `server/api/` holds the REST
surface, `server/utils/` the shared helpers. Every query is scoped by `user_id`.

Related: [`../docs/architecture/state-model.md`](../docs/architecture/state-model.md)
(composables + D1 schema), [`../docs/architecture/integrations.md`](../docs/architecture/integrations.md)
(SFL, taste-maker, TTS), [`../scripts/AGENTS.md`](../scripts/AGENTS.md) (Sleeper-side collectors).

## API routes

Routes follow REST conventions:

**Feeds**:
- `GET /api/feeds` - List user's feeds with unread counts, sync-health fields (`lastError`, `errorCount`, `isActive`), and `newestArticleAt` (powers the Sources health notes). `newestArticleAt` is a correlated `MAX()` per feed over `idx_article_feed_id_published_at` — one index seek per feed, never a GROUP BY over every article the user owns; the unread count walks `idx_article_feed_id_is_read`, which is why the nightly `rest-faded` job matters
- `POST /api/feeds` - Add new feed by exact feed URL (409 if already subscribed)
- `POST /api/feeds/discover` - Discover RSS feeds from a URL
- `POST /api/feeds/add-smart` - **The Sources add form's endpoint**: best-effort add from any URL, incl. a bare domain ("vg.no"). Tries the URL as a direct feed, else runs discovery (`server/utils/feedDiscovery.ts`: `<link rel="alternate">` tags resolved against the post-redirect page URL, deduped, entities decoded; falls back to probing common paths — HEAD then GET, stopping at the first hit since the pattern aliases are duplicates of the same feed). Exactly one feed found ⇒ subscribes immediately. Returns a discriminated union: `feed_added` / `feed_exists` / `feeds_discovered` (several feeds — the UI opens `FeedPickerOverlay`) / `article_detected` (an article page, incl. extracted content/description/imageUrl — the UI opens `SaveArticleOverlay`) / `unknown` (title+url suggestion — same overlay, bare). Feed insertion is shared with `POST /api/feeds` via `addFeedForUser()` in `server/utils/addFeed.ts` (initial article import runs through a 5-wide concurrency pool — a serial loop kept subscribe calls waiting tens of seconds); extracted metadata is entity-decoded via `server/utils/htmlEntities.ts` (shared with feedDiscovery)
- `GET /api/feeds/:id` - Single feed
- `DELETE /api/feeds/:id` - Delete feed
- `POST /api/feeds/:id/refresh` - Manually refresh a feed (400 for push-only `found`/`manual` kinds — there is no upstream to fetch)
- `PATCH /api/feeds/:id` - Update feed settings: `{ halfLifeHours: number 1–8760 | -1 | null }` (-1 = the ∞ pace, null = default; the Sources "Pace" button cycles the `utils/decay.ts` presets through this)
- `PATCH /api/feeds/:id/tags` - Update feed tags

**Articles**:
- `GET /api/articles` - List articles with filtering (feedId, feedIds, isRead, tag (case-insensitive ASCII; 404 if unknown; empty list if tag has no feeds), `inProgress=true` — unread articles with `read_progress` inside the 3%–95% restore band, ordered by `progress_updated_at` (migration `013`, most recently touched first; the shelf's "Continue reading" strip). Rows include `readProgress`.) Unread queries suppress folded cross-source duplicates (`canonical_article_id IS NULL`). **`decay=true`** (the deck/grid entrance — `useArticles` sends it with every unread query): orders by age measured in half-lives multiplied by `TASTE_BOOST` (personal `taste_score` 0.45..1.80, falling back to TypeSafe `INTEREST_BOOST` 0.75..1.25 when unscored) and **fades** rss articles older than 3 unboosted half-lives out of the rows (found/manual kinds, the ∞ pace (`half_life_hours = -1`), and NULL-dated rows are exempt). **`surface=morning|all`** (sent on main Deck/Topic views when `feedId` is absent): when `morning` and the user has a trained `TasteProfile`, keeps articles meeting `morning_threshold` (or unscored / cross-source / Found / high-Jev) and applies 2-consecutive-per-feed diversity (`diversifyFeedOrder`) on page 1. No `total` in the response: `hasMore` comes from fetching `limit + 1` rows. SQL constants at the top of `index.get.ts` mirror `utils/decay.ts` — change in lockstep. Ignored when combined with `inProgress`.
- `GET /api/articles/:id` - Single article with full content, `tasteScore`, `tasteReasons`, and `alsoIn` cross-source siblings
- `PATCH /api/articles/:id/read` - Mark article as read/unread (`{ isRead, skipped? }`; when `skipped: true`, stamps `skipped_at` only if `read_progress < 0.15`; undo clears `skipped_at`)
- `POST /api/articles/:id/skip` - Record an explicit deck/grid skip (`skipped_at` when `read_progress < 0.15`) without marking read — feeds negative signal into the personal taste model
- `PATCH /api/articles/:id/progress` - Save the reading position `{ progress: 0..1 }` (fraction of scrollable height; clamped server-side)
- `POST /api/articles/mark-all-read` - Bulk mark as read (`{ feedId? | tag? | articleIds? }` — `tag` resolves like the list endpoint: NOCASE match, 404 if unknown, no-feeds tag marks nothing; drives the grid's bottom "Mark all read" via `markAllAsRead(feedId?, tag?)` in `useArticles`)
- `DELETE /api/articles/:id/delete` - Delete article — manual additions and Found cards only; regular RSS articles 400 (the route file is `[id]/delete.delete.ts`; note the `/delete` suffix — there is no bare `DELETE /api/articles/:id`)
- `POST /api/articles/:id/save` - Save article (shelf)
- `DELETE /api/articles/:id/save` - Unsave article
- `POST /api/articles/:id/elevate` - Elevate to SFL (creates a page idea, marks read) — see "Elevate to SFL"
- `DELETE /api/articles/:id/elevate` - Undo an elevate (no body/params — the idea to delete is read from `Article.sfl_idea_id`, set by the elevate; DELETE bodies are dropped by the Workers entry anyway)
- `POST /api/articles/:id/fetch-fulltext` - Fetch + store full article body (RSS often gives only excerpts)
- `POST /api/articles/fetch-fulltext-bulk` - Batch full-text fetch
- `POST /api/articles/manual` - Add a manual (non-RSS) article

**Personal taste ranking & cross-source dedup** (migration `023`, `utils/tasteModel.ts`, `server/utils/tasteProfile.ts`, `server/utils/dedupe.ts`):
- `GET /api/taste` - Transparent readout of the user's `TasteProfile` (signal counts, top/low feeds, learned keywords with Reader/SFL provenance, authors, SFL domains, overrides, `morningThreshold`, folded duplicate count, live top-8 unread preview)
- `POST /api/taste/retrain` - User-triggered cross-source dedup sweep + retrain from D1 signals & SFL saves + batch rescore of unread articles
- `PATCH /api/taste/overrides` - Persist manual feed/keyword boosts/mutes and/or `morningThreshold`, immediately rescoring unread articles
- `POST /api/internal/train-taste` - Cron entry (Bearer `NUXT_CRON_KEY`, `reader-train-taste.timer`, trigger `scripts/train-taste.mjs`): sweeps unread cross-source duplicates across all feeds, retrains each user's `TasteProfile`, and batch-scores unread canonical articles

**Good reads** (the star at the end of the reader — independent of the shelf, like highlights):
- `GET /api/good-reads` - Every good read the user owns, newest first, joined with article + feed title — powers the `/good-reads` room
- `POST /api/articles/:id/good-read` - Mark the article a good read (`INSERT OR IGNORE` into `GoodRead`; verifies feed ownership)
- `DELETE /api/articles/:id/good-read` - Unmark (id in path, no body). `GET /api/articles/:id` carries `isGoodRead` so the reader renders the star without a second fetch

**Highlights** (see "Highlights → SFL"):
- `GET /api/highlights` - Every highlight the user owns, newest first, joined with article title/url + feed title — powers the `/highlights` room. Optional `?q=` (min 2 chars, case-insensitive LIKE on quote/note — highlights are not in the FTS index) and `?limit=` — the command palette's highlight search
- `GET /api/articles/:id/highlights` - List the article's highlights (ordered by `start_offset`)
- `POST /api/articles/:id/highlights` - Create a highlight `{ quote, note, startOffset, endOffset }` → SFL `quote` idea + local row + best-effort taste-maker mirror (see "Highlights → taste-maker")
- `DELETE /api/highlights/:id` - Delete a highlight (id in path, no body) + its SFL idea + best-effort taste-maker undo

**Saved Articles**:
- `GET /api/saved-articles` - List user's saved articles (optional tag filter); `?fields=ids` returns just `{ ids }` — what the deck and reader use for "is this saved?"
- `GET /api/saved-articles/counts` - Saved counts
- `PATCH /api/saved-articles/:id/tags` - Update saved article tags

**Tags & Topics**:
- `GET /api/topics` - Dynamic topic selection (`utils/topics.ts`): computes per-tag flowing unread count (matching Deck `DECAY` horizon), 72h fresh count, TypeSafe high-interest count & mean, and 30d engagement (saves/highlights/good-reads) in one `db.batch()`, filters out reserved top-level routes and manual feeds, and returns ranked `topics` + `featuredSlugs` (top 6 active)
- `GET /api/tags` - List user's tags with usage counts
- `POST /api/tags` - Create tag
- `PATCH /api/tags/:id` - Update tag
- `DELETE /api/tags/:id` - Delete tag

**Search**:
- `GET /api/search?q=…` - Full-text search over the user's articles via the `ArticleFts` FTS5 table (migration `014`; title / summary / body text, rowid = Article.id), ranked by bm25 (title weighted 8, summary 3, body 1). Query building (`buildFtsQuery`) quotes every token (FTS syntax can't leak) and prefix-matches the last one. Each hit carries a `snippet` with matches wrapped in private-use-area sentinels (``/``) — the client escapes HTML then swaps them for `<mark>` (`utils/searchRender.ts`, pure + unit-tested). Index maintenance lives in `server/utils/searchIndex.ts` (best-effort — an index failure never fails the article write): written on insert (`insertArticleWithContent`; URL-dedup tombstones skipped), body-refreshed on full-text fetch, replaced on ingest `replace`, and explicitly deleted on article/feed delete (FTS doesn't cascade). Backfill: `POST /api/internal/backfill-search` (Bearer `NUXT_CRON_KEY`, 50/batch with an R2 read each — repeat until `remaining: 0`)

**Discover** (blogroll-graph recommendations — see "Discover (blogroll graph)"):
- `GET /api/discover` - Ready candidates ranked by recommender count (`json_group_array` for via-titles — feed titles can contain any separator), then newest article
- `POST /api/discover/:id/subscribe` - Add the candidate's feed via `addFeedForUser` and mark the row `subscribed`; a feed dead since the probe bumps `attempts` and 422s
- `POST /api/discover/:id/dismiss` - Mark `dismissed` (terminal; the row stays forever as the dedupe fence)
- `POST /api/discover/candidates` - **The source-agnostic ingest seam** (the `/api/ingest` of candidates): external collectors POST `{ source, label?, candidates: [{url, feedUrl?, title?}] }` (≤50; MCP-token auth scopes to the calling user) and the crawl's resolve/probe stages take it from there. Idempotent; existing candidates of any status only gain the labeled edge. Collectors today: `scripts/hn-frontpage-candidates.mjs` (source `hn-frontpage`), `scripts/feed-candidates.mjs` (source `sfl-saves`), and `scripts/ooh-directory-candidates.mjs` (source `ooh-directory`)
- `POST /api/discover/refresh` - Session-authed "Look now": a small crawl scoped to the current user (2 sites / 2 resolves / 3 probes ≈ 32 fetches — sized for ONE invocation's budget); self-limiting via the 7-day floor
- `POST /api/internal/rest-faded` - Nightly rest (Bearer `NUXT_CRON_KEY`, `reader-rest-faded.timer` 03:20, trigger `scripts/rest-faded.mjs`). Marks rss articles past the fade horizon (3 half-lives, same SQL as the decay filter — change in lockstep) as read with `rested_at` set and `read_at` NULL (reading stats never count them; migration `020`). Exempt: found/manual feeds, the ∞ pace, `GoodRead` and `SavedArticle` rows (`NOT EXISTS`), and anything with a saved reading position. `?limit=` batch (default 2000); returns `{ rested, done }`, the script repeats until done.
- `POST /api/internal/score-interest` - TypeSafe interest scoring (Bearer `NUXT_CRON_KEY`, `reader-score-interest.timer` every 30 min, trigger `scripts/score-interest.mjs`). Fills `Article.interest` for unscored, unread articles from the last 7 days (up to `?limit=` per call, default 40 / max 45 so subrequests stay safely below Workers' 50-fetch ceiling, flushed in `db.batch()`). See "Interest score (TypeSafe Jev)" below.
- `POST /api/internal/discover-crawl` - Cron entry (Bearer `NUXT_CRON_KEY`, `reader-discover-crawl.timer` every 6h). Body `{ stage: 'crawl'|'resolve'|'probe' }` runs ONE stage per invocation — the Worker's per-invocation fetch budget is **~50 in practice** (free-plan cap; seed runs proved it), so the trigger script POSTs a 5-call sequence (crawl ×1, resolve ×3, probe ×1), each call its own invocation with its own budget. No body ⇒ whole pipeline with tiny batches (hand-testing)

**Sync**:
- `POST /api/sync` - Sync all active feeds for the user

**Read aloud** (see "Read aloud (TTS)"):
- `POST /api/tts` - Synthesize speech for one text chunk `{ text ≤3000 chars }` → `audio/wav`. Session/MCP-authed proxy to the `reader-tts` service on Sleeper; 503 when `NUXT_TTS_API_URL`/`NUXT_TTS_API_KEY` are unset (fails soft, mirrors SFL)

**Ingest** (the "Found" feed — collectors in [`../scripts/AGENTS.md`](../scripts/AGENTS.md)):
- `POST /api/ingest` - Generic, source-agnostic seam. MCP-authed. Body `{ source, externalId, url, title, author?, content?, summary?, imageUrl?, publishedAt?, replace? }` → resolves/creates the user's `kind='found'` feed (via `resolveFoundFeed` in `server/utils/foundFeed.ts`, shared with the X sync) and inserts an unread article (guid = `${source}:${externalId}`, idempotent). Does **not** save or mark read. `replace: true` rebuilds an already-ingested guid in place — metadata + R2 body overwritten, card returned to unread (used by `ai-digest-sync.mjs --replace` to regenerate a day's digest). **Cross-source URL dedup**: a new guid whose normalized URL (`server/utils/urlNormalize.ts`, `Article.url_norm`, migration `012`) already exists in the user's Found feed lands as a **read tombstone** (no body) instead of a second visible card — the guid is still recorded so collectors' "stop once a page isn't all-new" paging stays honest. Same check in the Worker-side `sync-sources` inserts. Backfill for pre-012 rows: `POST /api/internal/backfill-url-norm` (Bearer `NUXT_CRON_KEY`, batched — repeat until `remaining: 0`).

**Email ingest** (forward-to-save via `reader@phareim.no`):
- `POST /api/internal/email-ingest` - Bearer `NUXT_EMAIL_INGEST_KEY` (its own secret, not the cron key). Called by the standalone **`reader-email` Worker** in `email-worker/` (Nitro's generated entry can't grow an `email()` handler); it deploys via `.github/workflows/deploy-email-worker.yml` (path-filtered) or `npx wrangler deploy` from `email-worker/`. Sender resolution, the default account, caps, email rigs, `cleanEmailHtml`, and the one-time Email Routing dashboard step: [`docs/email-ingest.md`](../docs/email-ingest.md).

**Linked sources** (connect X / Reddit / Hacker News / GitHub on Sources — sync, renderers and cost in "Linked sources" below):
- `GET /api/auth/x/start` / `GET /api/auth/reddit/start` - Begin that provider's OAuth2 dance (browser navigation, not `$fetch`): state (+ PKCE verifier for X; Reddit has no PKCE) in a 10-min cookie, redirect to the authorize page. Session-authed, open to **every** signed-in user
- `GET /api/auth/x/callback` / `GET /api/auth/reddit/callback` - Lands back from the provider: verifies state, exchanges the code, resolves the handle (`users/me` / `/api/v1/me`), upserts the `LinkedSource` row. Always redirects to `/sources?linked=<source>|error=<source>` (never strands the user on JSON)
- `POST /api/sources/links/hackernews` - Link HN by username `{ username }` — favorites are public, so no OAuth: validates the user via the Firebase API and stores the name (NULL credentials)
- `POST /api/sources/links/github` - Link GitHub by username `{ username }` — stars are public, same shape as HN: validates via `GET api.github.com/users/:name`, stores the canonical login (NULL credentials)
- `GET /api/sources/links` - Status for the Sources section: one entry per known source `{ source, available, linked, handle, lastSyncAt, lastError }`; `available:false` (unconfigured OAuth client) hides that row in the UI
- `DELETE /api/sources/links/:source` - Unlink one source: best-effort token revoke upstream (X/Reddit), drop the row. Already-ingested Found articles stay
- `POST /api/internal/sync-sources` - Worker-side sync for **every** `LinkedSource` row (Bearer `NUXT_CRON_KEY`, `reader-sources-sync.timer`); see "Linked sources" below

## Authentication, identity, and multi-user

**Authentication**: `getOptionalUser()` is the core auth primitive — it resolves MCP token (via `X-MCP-Token` header) or session cookie, returning `null` if unauthenticated. `getAuthenticatedUser()` wraps it and throws 401. Use `toPublicUser(user)` from `server/utils/auth.ts` to shape user objects for API responses. Password hashing in `server/utils/password.ts` (PBKDF2 via Web Crypto, constant-time comparison), session management in `server/utils/session.ts`, client composable in `composables/useAuth.ts`. Auth API routes: `POST /api/auth/sign-in`, `POST /api/auth/sign-up`, `POST /api/auth/sign-out`, `GET /api/auth/session`.

**Reader as identity provider**: in production the `session_token` cookie is set with `domain: .phareim.no` (`cookieOptions()` in `server/utils/session.ts`; dev stays host-only) so the sibling webapps **do.phareim.no** (`~/github/do-web`) and **write.phareim.no** (`~/github/write-web`) receive it. Those Workers bind the same `reader-service` D1 database and validate the session **read-only** (they never write `session`/`User`; Reader owns the schema and expiry cleanup). Unauthenticated visits there bounce to `reader.phareim.no/login?redirect=<url back>`, which hands the visitor on to **auth.phareim.no** (`~/github/auth`): full loads via `server/middleware/loginHandover.ts`, in-app navigations via `pages/login.vue`, both building the URL with `utils/authLogin.ts`. auth.phareim.no is the themed login page (Neon Dreams or paper) and forwards sign-in/sign-up/sign-out/session to this Worker's `/api/auth/*` through a service binding, so the invite code and rate limiting stay here. The local form still answers `/login?direct=1`, in dev, and in the installed PWA (an iOS home-screen app has its own cookie jar). `pages/login.vue` validates `?redirect=` (`safeRedirect`: https + `phareim.no`/`*.phareim.no` hostnames, or local `/` paths — anything else falls back to `/`). `destroySession` deletes both the domain-wide and the legacy host-only cookie variants. **Reader's own pages** are gated by `middleware/auth.global.ts`: on SSR it asks `/api/auth/session` with the request cookie (via `useRequestFetch`), fills `useAuth`'s state, and answers a definite `{ user: null }` with 302 to `/login?redirect=<path>` — never when the check itself fails (the page renders and the client decides). Public, with no server check at all: `/` (the signed-out doorstep and the PWA start page — a server bounce would push the iOS PWA into the auth.phareim.no sheet, and the service worker precaches the `/` shell cache-first, so a session answer baked into its payload would go stale) and `/login`; unmatched paths keep their 404.

**Multi-user hardening:**
- **Sign-up is invite-only**: `POST /api/auth/sign-up` requires `inviteCode` matching the `NUXT_INVITE_CODE` secret, case-insensitive and trimmed (unset ⇒ sign-ups closed, 403). The invite also guards the legacy claim branch (an existing `User` row without `password_hash` gets its password set by the first sign-up with that email — this doubles as the **password-reset flow**: to reset someone, `UPDATE "User" SET password_hash = NULL WHERE email = ?` in D1 and have them "sign up" again with the invite code).
- **Password policy**: `server/utils/passwordPolicy.ts` — ≥12 chars with a letter and a digit, enforced at sign-up only (existing passwords grandfathered).
- **Security middleware & SSRF hardening**: `server/middleware/csrf.ts` enforces same-origin on browser state-changing requests (blocking same-site `*.phareim.no` cross-origin posts and form-encoded CSRF while allowing `/api/internal/*`, `X-MCP-Token`, and server-to-server service-binding calls from `auth.phareim.no`/`thoughts.phareim.no`); `server/middleware/securityHeaders.ts` sets `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Content-Security-Policy`; `server/utils/safeUrl.ts` validates `http:`/`https:` schemes, blocks private/loopback/link-local hosts, caps response bytes, and validates redirect hops; internal routes use constant-time `requireBearerSecret()` (`server/utils/auth.ts`); OAuth state cookies bind `userId` and use `__Host-` in production.
- **Auth rate limiting**: `server/utils/authRateLimit.ts` + `auth_attempt` table (migration `009-auth-attempts.sql`, IP+time index in `022`) — ≥10 failed attempts against one email in 10 min ⇒ 429; sign-up also enforces ≥10 failures per IP in 10 min, and sign-in enforces a secondary 30/10 min per-IP spray limit plus dummy PBKDF2 timing parity for unknown emails.
- **Personal integrations are allowlisted** (`NUXT_PERSONAL_EMAILS`, checked by `server/utils/personal.ts`): SFL elevate (403 from both elevate routes) and the highlight→SFL mirror (skipped — guest highlights stay local with `sfl_idea_id = NULL`). **Read-aloud is deliberately NOT gated** — Petter foots the TTS bill for guests (session auth still required). `GET /api/auth/session` returns `features: { personal }`; the UI hides Elevate in the reader for guests, and `CardStack` takes `canElevate` (**defaults true via `withDefaults` — Vue casts absent boolean props to false**) and springs the card back with a toast.
- **Background sync**: `POST /api/internal/sync-stale` (Bearer `NUXT_CRON_KEY`) syncs the ≤5 stalest active RSS feeds (>1h old) across ALL users per call; a systemd user timer on Sleeper (`reader-sync-stale.timer`, every 10 min, units in `scripts/systemd/`, trigger script `scripts/sync-stale.mjs`, key in `~/.config/reader/env` `READER_CRON_KEY`) provides the cadence, so nobody needs shift+r. `syncSingleFeed` asks D1 which of the feed's guids are known (`knownGuids`, one SELECT per feed) and inserts only the rest: D1 counts every `INSERT OR IGNORE` as a write, even a no-op.
- **Cold-start UX**: `DeckEmptyState` shows "add your first feed" (→ /sources) when the account has no feeds; `BottomBar` hides the Found tab for accounts without a `kind='found'` feed.

## Database access

**Database Access**: Use `getD1()` from `~/server/utils/cloudflare` to query data and `getArticleBucket()` for article content (R2). Both read `event.context.cloudflare.env` and throw a 500 if the binding is missing — so they only work inside a request handler with the Cloudflare runtime (i.e. via `npm run dev`/`preview` or deployed, not in a bare Node script). Table names are quoted PascalCase in SQL (`"Feed"`, `"Article"`), and every query is scoped by `user_id`. D1's `.run()` reports insert metadata under `meta` — read ids/changes via `lastRowId()` / `rowsChanged()` from `server/utils/d1Result.ts`, never `result.lastRowId` (always undefined on D1). Worker invocations are capped at 1000 subrequests; storing article content costs ~3 per article, which is why per-sync intake defaults to 100 (`MAX_ARTICLES_PER_FEED` overrides). Feed delete stays under the cap by reading the feed's note keys in one statement and deleting R2 objects in batches (`deleteStoredObjects` in `server/utils/article-content.ts`), never one round trip per article. **D1 rejects a statement with more than 100 bound parameters**: chunk an id list (`knownGuids`, `deleteFtsRows`), or, when the ids are integers read back from D1, write them into the SQL past 90 of them (`GET /api/articles`, mark-all-read by tag). `__tests__/mocks/nitro.ts` enforces the cap in its fake D1.

## Image proxy

`GET /api/img?w=<1080|480>&u=<url>` (`server/api/img.get.ts`) serves remote article images as width-capped WebP through the Worker's **Cloudflare Images binding** (`IMAGES` in `wrangler.toml`). Order: validate `http:`/`https:` public URL (`safeUrl.ts`) → **session check (`hasValidSession`, always before edge-cache reads)** → edge cache (`caches.default`) → safe upstream fetch (`safeFetch`, 10s timeout, manual redirect validation, streaming 25 MB byte cap) → never proxy `image/svg+xml` on Reader's origin (`sec-fetch-dest: image` falls back to 302 so `<img src="...svg">` diagrams still render off-origin; direct/document requests get `415` with sandbox CSP) → verify allowlisted raster MIME or sniff raster magic bytes (`sniffRasterMime` for empty/`octet-stream` responses like SMBC `.webp`) → transform when over 150 KB and not GIF, else pass bytes through. Verified raster responses return `Cache-Control: private, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, and `Cross-Origin-Resource-Policy: same-site` (deliberately omitting `CSP: sandbox` on binary raster responses — Safari/WebKit breaks sandboxed image subresources; legacy edge-cached entries have `content-security-policy` stripped on hit; stored in `caches.default` as `public`, strictly gated behind `hasValidSession`). Failed fetches never 302-redirect top-level document navigations (`sec-fetch-dest: document` gets 502 instead of an open redirect). Local `npm run dev` has no `IMAGES` binding, so everything passes through.

## Interest score (TypeSafe Jev)

`Article.interest` (0..2, NULL = unscored) gently boosts deck ranking and never filters; it fails soft to `null`. Request shape, boost formula and evaluation: [`../docs/architecture/interest-score.md`](../docs/architecture/interest-score.md).

## Feed parsing and sync

**Feed Parsing**: Use `parseFeed()` from `server/utils/feedParser.ts` (wraps `@extractus/feed-extractor`). Feed favicons come from Google's S2 favicon service (`https://www.google.com/s2/favicons?domain=…`) derived from the feed's domain — never Unsplash. Lead images come from `extractImageUrl()` in `server/utils/feedImage.ts` (pure, unit-tested): image enclosure → media:content/media:thumbnail (incl. inside YouTube's media:group) → itunes:image → first `<img>` in the body. feed-extractor parses XML with fast-xml-parser, so element attributes arrive as `@_url`/`@_type`/`@_href` and repeated elements as arrays — never read the xml2js `$.url` shape.

**Feed Sync**: Use `syncSingleFeed()` from `server/utils/feedSync.ts` for syncing a single feed (shared by both `/api/sync` and `/api/feeds/:id/refresh`).

**Tag Operations**: Use `getOrCreateTag()` from `server/utils/tags.ts` for get-or-create tag pattern (shared by feed tags, saved article tags, and manual article endpoints).

**Comic/image-led feeds**: feed-extractor's `normalization` **strips HTML from the entry body**, so feeds without `content:encoded` (xkcd, SMBC, Oglaf — RSS `description` or Atom `content`/`summary` only) would lose their `<img>` at sync time and fall through to the (hopeless) full-text path. `parseFeed` captures the raw markup via `getExtraEntryFields` (`descriptionHtml`, with `rawEntryText` handling fast-xml-parser's `{'#text': …}` shape) and prefers it over the normalized description, so a comic card carries its comic straight from the feed.

**Relative URLs in RSS bodies**: publisher HTML in `content:encoded`/`descriptionHtml` frequently carries root- or document-relative `img`/`a` URLs, which break once stored verbatim and rendered on `reader.phareim.no`'s origin. `server/utils/resolveContentUrls.ts` (pure, unit-tested) rewrites `a[href]`/`img[src]`/`[srcset]` to absolute via `new URL(value, base)`; `parseFeed` runs it over the raw body before storing (`base` = the entry's own link, else the feed's site URL, else the feed URL) and passes the same `base` into `extractImageUrl()`'s content-`<img>` fallback (`server/utils/feedImage.ts`). The full-text Readability path (`extractContent.ts`) uses the same shared util post-parse (Readability's own `_fixRelativeUris` only covers `img`/`a`/`media` attributes it recognizes on the *pre-parse* DOM; ours is the belt-and-braces pass on the serialized output).

Known gap: a small number of LessWrong posts (MathJax-heavy) still carry relative URLs because a linkedom re-parse exceeds the Worker CPU limit; a regex-based `src=`/`href=` rewrite would fix them. `POST /api/internal/backfill-relative-urls` (Bearer `NUXT_CRON_KEY`, `?afterId=`/`?limit=`) is the repair tool.

## Full-text fetching

**Full-text fetching**: RSS items frequently carry only an excerpt. `server/utils/fulltext.ts` (`fetchFullText`) fetches the source URL (15s timeout, browser UA), extracts **rich HTML** via `server/utils/extractContent.ts` — Mozilla Readability on a `linkedom/worker` DOM (import the `/worker` entry, NOT bare `linkedom`: it's the Workers-safe ESM build), with a `<base href>` injected so relative URLs resolve against the article URL, lazy `data-src` images promoted, and the old regex pipeline kept as a `paragraphize`d plain-text fallback — and stores the body in R2 via `article-content.ts`. `extractContent.ts` is pure (no D1/R2/h3 imports) so Jest tests it directly (`__tests__/server/extractContent.test.ts`; under Jest, `linkedom/worker` is mapped to the CJS entry in `jest.config.js`). The reader auto-triggers fetch when the stored body is **thin** (under ~1200 visible chars) **or truncated** — `utils/truncation.ts` (`looksTruncated`, pure + unit-tested) detects a feed "read-more" footer (Ars Technica's trailing `<a>Read full article</a>`, FeedBurner's "Continue reading", a `[…]` bracket, or a short trailing anchor pointing back at the article's own URL) so a multi-paragraph excerpt that clears the length gate still upgrades. Neither path fires when `full_text_status` is `failed`, `skipped`, or already `fetched`, or when the article's feed is `kind='found'` (the GET response carries `feedKind`) — Found items are pushed fully rendered by a collector, and fetching their source URL (an X post, say) would only scrape a JS shell; `POST /api/articles/:id/fetch-fulltext` enforces the same guard server-side (marks the row `skipped`), and the bulk endpoint excludes found feeds in SQL. The reader also silently re-fetches once when a stored body is tag-less legacy plain text (unless failed/skipped) to upgrade it to rich HTML. **Extraction never blindly overwrites the stored body**: `acceptExtraction` (in `extractContent.ts`, pure, unit-tested) rejects a result that is still thin (<1200 visible chars) while missing the page's own lead image (Readability latching onto page chrome — xkcd's footer instead of the comic), that trades an image-bearing body for an imageless one, or that carries less visible text than what's already stored; a rejected extraction returns `skipped` and keeps the original (`fetchFullText` reads the existing body via the article's `contentKey`, which both routes pass). When extraction finds nothing but the page has a lead image and the stored body is empty, the image itself becomes the body (`<p><img></p>` — comics like Oglaf, where the strip *is* the article). Since we already hold the page HTML, `fetchFullText` also backfills the card image (even when the body is rejected): `extractLeadImage` (in `extractContent.ts`, pure, unit-tested) takes og:image / twitter:image from the head (relative URLs resolved, non-http schemes rejected), else the first `<img>` of the extracted content, and the D1 update sets `image_url` only when it is NULL, empty, or legacy Unsplash filler — a real RSS image is never overwritten. `fetchFullText` returns the resulting `imageUrl` (read back after the update) and the `POST /api/articles/:id/fetch-fulltext` response carries it, so a caller can update a card in place without re-fetching the whole article.

## Per-feed rigs

`server/utils/feedRigs/`: per-host `entry`/`extract` hooks, both fail-soft into the generic pipeline. Procedure: the **`feed-rigs`** skill; current rigs and their quirks: [`../docs/architecture/feed-rigs.md`](../docs/architecture/feed-rigs.md).

## Anthropic bridge feeds

`GET /api/bridge/anthropic/[news|engineering|alignment]` (public) serves RSS for sections Anthropic publishes without a feed; an empty parse returns 5xx on purpose. Parsers and fixtures: [`../docs/architecture/anthropic-bridge.md`](../docs/architecture/anthropic-bridge.md).

## Linked sources (Worker-side X / Reddit / HN / GitHub)

Users connect these four on the Sources page ("Linked sources") and the Worker syncs
them itself; they are **not** Sleeper-side collectors (those live in
[`../scripts/AGENTS.md`](../scripts/AGENTS.md)).

- **Storage**: one row per (user, source) in the `LinkedSource` table (migrations `010` → `011`). OAuth token sets live in a `credentials` JSON column; HN + GitHub carry NULL — favorites/stars are public, linked by username only.
- **Sync**: `POST /api/internal/sync-sources` (Bearer `NUXT_CRON_KEY`, `reader-sources-sync.timer` at 07/19:30) dispatches per source: refresh-if-near-expiry (X **and Reddit rotate refresh tokens** — rotations persist to D1 immediately; this endpoint is the credentials' only refresher), page newest-first (X 10/page ≤5 pages; Reddit 50/page ≤5; HN 30/page ≤2; GitHub 30/page ≤2), stop once a page isn't all-new (D1 guid check, no local seen-set: `x-bookmark:<id>` / `reddit:<fullname>` / `hn-favorite:<id>` / `github-star:<repo id>`), render, insert into that user's Found feed. A failing source records `last_error` on its row and never blocks the others (GitHub's unauthenticated API allows 60 req/h per Worker-egress IP — a 403 burst lands in `last_error` and the next run retries).
- **Renderers** (pure, unit-tested): `server/utils/xRender.ts` — quoted/reply context + native X Articles with the heading heuristic, and `mediaBlock`, which renders video/animated_gif as a real `<video controls poster>` off the highest-bitrate `video/mp4` entry in `media.variants` (falling back to the still when only HLS is offered). **`variants` must stay in `X_PARAMS['media.fields']`** in `sync-sources.post.ts` — without it there is no mp4 to play and every video degrades to its poster. Lead/cover images use `mediaUrl`, which returns a still (`preview_image_url` for video) and never an mp4. `server/utils/redditRender.ts` — t3 posts + t1 comments from the raw_json=1 listing, ported from the never-enabled `scripts/reddit-saved-sync.mjs`. `server/utils/hn.ts` — favorites-page id scrape + Firebase item hydration. `server/utils/githubStars.ts` — starred-repo cards from the `star+json` listing, `starred_at` as the card date, owner avatar as the image.
- Reddit calls all carry the required `User-Agent` (`REDDIT_UA` in `server/utils/redditOauth.ts`); GitHub ones likewise (`GITHUB_UA`).
- **Who may link**: every signed-in user. X bills Petter ~$0.005/post; Reddit, HN and GitHub are free.
- `scripts/x-bookmark-sync.mjs` is the retired Sleeper-side X collector, kept for reference; its timer is not installed.
- **Config**: `NUXT_X_CLIENT_ID` + `NUXT_REDDIT_CLIENT_ID` (wrangler `[vars]`) with `NUXT_X_CLIENT_SECRET` + `NUXT_REDDIT_CLIENT_SECRET` (Worker secrets); redirect URIs `https://reader.phareim.no/api/auth/{x,reddit}/callback` must be registered on the respective apps. A missing pair fails soft — that source's row is hidden.

## Discover crawl (blogroll graph)

Three resumable stages (crawl → resolve → probe), one stage per Worker invocation because of the ~50-fetch budget. Parsing, statuses and cadence: [`../docs/architecture/discover-crawl.md`](../docs/architecture/discover-crawl.md).

## Testing feed discovery

The app can discover feeds from:
- Direct RSS/Atom feed URLs
- Website URLs (looks for `<link>` tags pointing to feeds)
- Returns multiple feeds if found (e.g., multiple RSS versions)
