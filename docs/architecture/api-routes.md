# API routes

What each route in `server/api/` does beyond its name: request and response shapes, limits, and why.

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
- `POST /api/articles/:id/elevate` - Elevate to SFL (creates a page idea, marks read) — see "Elevate to SFL" in [`integrations.md`](integrations.md)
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

**Highlights** (see "Highlights → SFL" in [`integrations.md`](integrations.md)):
- `GET /api/highlights` - Every highlight the user owns, newest first, joined with article title/url + feed title — powers the `/highlights` room. Optional `?q=` (min 2 chars, case-insensitive LIKE on quote/note — highlights are not in the FTS index) and `?limit=` — the command palette's highlight search
- `GET /api/articles/:id/highlights` - List the article's highlights (ordered by `start_offset`)
- `POST /api/articles/:id/highlights` - Create a highlight `{ quote, note, startOffset, endOffset }` → SFL `quote` idea + local row + best-effort taste-maker mirror (see "Highlights → taste-maker" there)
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

**Discover** (blogroll-graph recommendations — see [`discover-crawl.md`](discover-crawl.md)):
- `GET /api/discover` - Ready candidates ranked by recommender count (`json_group_array` for via-titles — feed titles can contain any separator), then newest article
- `POST /api/discover/:id/subscribe` - Add the candidate's feed via `addFeedForUser` and mark the row `subscribed`; a feed dead since the probe bumps `attempts` and 422s
- `POST /api/discover/:id/dismiss` - Mark `dismissed` (terminal; the row stays forever as the dedupe fence)
- `POST /api/discover/candidates` - **The source-agnostic ingest seam** (the `/api/ingest` of candidates): external collectors POST `{ source, label?, candidates: [{url, feedUrl?, title?}] }` (≤50; MCP-token auth scopes to the calling user) and the crawl's resolve/probe stages take it from there. Idempotent; existing candidates of any status only gain the labeled edge. Collectors today: `scripts/hn-frontpage-candidates.mjs` (source `hn-frontpage`), `scripts/feed-candidates.mjs` (source `sfl-saves`), and `scripts/ooh-directory-candidates.mjs` (source `ooh-directory`)
- `POST /api/discover/refresh` - Session-authed "Look now": a small crawl scoped to the current user (2 sites / 2 resolves / 3 probes ≈ 32 fetches — sized for ONE invocation's budget); self-limiting via the 7-day floor
- `POST /api/internal/rest-faded` - Nightly rest (Bearer `NUXT_CRON_KEY`, `reader-rest-faded.timer` 03:20, trigger `scripts/rest-faded.mjs`). Marks rss articles past the fade horizon (3 half-lives, same SQL as the decay filter — change in lockstep) as read with `rested_at` set and `read_at` NULL (reading stats never count them; migration `020`). Exempt: found/manual feeds, the ∞ pace, `GoodRead` and `SavedArticle` rows (`NOT EXISTS`), and anything with a saved reading position. `?limit=` batch (default 2000); returns `{ rested, done }`, the script repeats until done.
- `POST /api/internal/score-interest` - TypeSafe interest scoring (Bearer `NUXT_CRON_KEY`, `reader-score-interest.timer` every 30 min, trigger `scripts/score-interest.mjs`). Fills `Article.interest` for unscored, unread articles from the last 7 days (up to `?limit=` per call, default 40 / max 45 so subrequests stay safely below Workers' 50-fetch ceiling, flushed in `db.batch()`). See [`interest-score.md`](interest-score.md).
- `POST /api/internal/discover-crawl` - Cron entry (Bearer `NUXT_CRON_KEY`, `reader-discover-crawl.timer` every 6h). Body `{ stage: 'crawl'|'resolve'|'probe' }` runs ONE stage per invocation — the Worker's per-invocation fetch budget is **~50 in practice** (free-plan cap; seed runs proved it), so the trigger script POSTs a 5-call sequence (crawl ×1, resolve ×3, probe ×1), each call its own invocation with its own budget. No body ⇒ whole pipeline with tiny batches (hand-testing)

**Sync**:
- `POST /api/sync` - Sync all active feeds for the user

**Read aloud** (see "Read aloud (TTS)" in [`integrations.md`](integrations.md)):
- `POST /api/tts` - Synthesize speech for one text chunk `{ text ≤3000 chars }` → `audio/wav`. Session/MCP-authed proxy to the `reader-tts` service on Sleeper; 503 when `NUXT_TTS_API_URL`/`NUXT_TTS_API_KEY` are unset (fails soft, mirrors SFL)
- `GET /api/tts/voices`, `GET /api/tts/avatar/:handle` - Narrators and their portraits, proxied from `reader-tts`; the SlopCore cast is for personal accounts only

**Ekko** (personal accounts; empty for guests):
- `POST /api/ekko/echoes`, `GET /api/ekko/drift`, `POST /api/ekko/feedback` - Proxy to the Ekko resurfacing service via `server/utils/ekko.ts`

**MCP setup**: `/api/user/mcp-token` (POST, DELETE), `/api/user/mcp-config`, `/api/setup-mcp`, `/api/install-mcp`, `/api/mcp/test` - see [`mcp-server.md`](mcp-server.md)

**Bridge feeds**: `GET /api/bridge/anthropic/:section` - see [`anthropic-bridge.md`](anthropic-bridge.md)

**Ingest** (the "Found" feed — collectors in [`../scripts/AGENTS.md`](../../scripts/AGENTS.md)):
- `POST /api/ingest` - Generic, source-agnostic seam. MCP-authed. Body `{ source, externalId, url, title, author?, content?, summary?, imageUrl?, publishedAt?, replace? }` → resolves/creates the user's `kind='found'` feed (via `resolveFoundFeed` in `server/utils/foundFeed.ts`, shared with the X sync) and inserts an unread article (guid = `${source}:${externalId}`, idempotent). Does **not** save or mark read. `replace: true` rebuilds an already-ingested guid in place — metadata + R2 body overwritten, card returned to unread (used by `ai-digest-sync.mjs --replace` to regenerate a day's digest). **Cross-source URL dedup**: a new guid whose normalized URL (`server/utils/urlNormalize.ts`, `Article.url_norm`, migration `012`) already exists in the user's Found feed lands as a **read tombstone** (no body) instead of a second visible card — the guid is still recorded so collectors' "stop once a page isn't all-new" paging stays honest. Same check in the Worker-side `sync-sources` inserts. Backfill for pre-012 rows: `POST /api/internal/backfill-url-norm` (Bearer `NUXT_CRON_KEY`, batched — repeat until `remaining: 0`).

**Email ingest** (forward-to-save via `reader@phareim.no`):
- `POST /api/internal/email-ingest` - Bearer `NUXT_EMAIL_INGEST_KEY` (its own secret, not the cron key). Called by the standalone **`reader-email` Worker** in `email-worker/` (Nitro's generated entry can't grow an `email()` handler); it deploys via `.github/workflows/deploy-email-worker.yml` (path-filtered) or `npx wrangler deploy` from `email-worker/`. Sender resolution, the default account, caps, email rigs, `cleanEmailHtml`, and the one-time Email Routing dashboard step: [`docs/email-ingest.md`](../email-ingest.md).

**Linked sources** (connect X / Reddit / Hacker News / GitHub on Sources — sync, renderers and cost in [`linked-sources.md`](linked-sources.md)):
- `GET /api/auth/x/start` / `GET /api/auth/reddit/start` - Begin that provider's OAuth2 dance (browser navigation, not `$fetch`): state (+ PKCE verifier for X; Reddit has no PKCE) in a 10-min cookie, redirect to the authorize page. Session-authed, open to **every** signed-in user
- `GET /api/auth/x/callback` / `GET /api/auth/reddit/callback` - Lands back from the provider: verifies state, exchanges the code, resolves the handle (`users/me` / `/api/v1/me`), upserts the `LinkedSource` row. Always redirects to `/sources?linked=<source>|error=<source>` (never strands the user on JSON)
- `POST /api/sources/links/hackernews` - Link HN by username `{ username }` — favorites are public, so no OAuth: validates the user via the Firebase API and stores the name (NULL credentials)
- `POST /api/sources/links/github` - Link GitHub by username `{ username }` — stars are public, same shape as HN: validates via `GET api.github.com/users/:name`, stores the canonical login (NULL credentials)
- `GET /api/sources/links` - Status for the Sources section: one entry per known source `{ source, available, linked, handle, lastSyncAt, lastError }`; `available:false` (unconfigured OAuth client) hides that row in the UI
- `DELETE /api/sources/links/:source` - Unlink one source: best-effort token revoke upstream (X/Reddit), drop the row. Already-ingested Found articles stay
- `GET /api/sources/x/timeline` - Authenticated (session or `X-MCP-Token`) single-page proxy for the caller's X reverse-chronological Following home feed (`GET /2/users/:id/timelines/reverse_chronological`; `limit` 5..100 default 40, `hours` 1..168 default 24, `exclude` default `replies`). Reuses the user's `LinkedSource` OAuth 2.0 token via shared `ensureFreshCredentials` in `server/utils/linkedSources.ts` so rotated refresh tokens persist immediately to D1
- `POST /api/internal/sync-sources` - Worker-side sync for **every** `LinkedSource` row (Bearer `NUXT_CRON_KEY`, `reader-sources-sync.timer`); see [`linked-sources.md`](linked-sources.md)
