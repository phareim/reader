# State model and database schema

How Reader holds state on the client (Nuxt `useState` composables) and on the server
(D1 tables). Cross-cutting — read this before adding a surface that needs new state.

## State management pattern

This app uses Nuxt's `useState` for global state management instead of Pinia/Vuex. Current composables:

- **`useArticles()`**: Article list, `unreadArticles` computed, `fetchArticles`, `markAsRead` (optimistic + local unread badge adjustment), `markReadLocally`, `markAllAsRead`, `warmArticle` (5-entry LRU), `loadArticle`; plus grid pagination (`total` / `hasMore` / `loadingMore` / `loadMoreArticles()`).
- **`useViewMode()`**: The deck ↔ grid preference for the reading entrance — `viewMode` (`'deck' | 'grid'`) + `setViewMode`, persisted in `localStorage['reader:viewMode']`.
- **`useTextSize()`**: Global root text-size preference (`80%`–`130%` step 10), persisted in `localStorage['reader:textSize']`.
- **`useReadingComfort()`**: Article prose size (`16px` / `17.5px` / `19.5px`) and column measure (`580px` / `660px`), persisted in `localStorage`, controlled from the reader's `Aa` popover (`plugins/text-size.client.ts` hydrates both on load).
- **`useFeeds()`**: Feed list, `feedsByTag` grouping (`'__inbox__'` for untagged feeds), `ensureFeeds()` (cached per session), `adjustUnreadCount()`, `resetFeeds()`, add/delete/sync (paged ≤15 RSS feeds per Worker call)/tag/half-life operations.
- **`useTopics()`**: Dynamic topic selection (`GET /api/topics` + `utils/topics.ts`): ranked active topics (top 6 featured + user pins in `localStorage['reader:pinnedTopics']`), optimistic count sync on read/swipe, shared by `TopicBar`, `WorkspaceSidebar`, and `CommandPalette`.
- **`useSavedArticles()`**: Saved article IDs (`Set`), `ensureSavedArticleIds`, `saveArticle` / `unsaveArticle` / `isSaved` / `resetSavedArticles`.
- **`useGoodReads()`**: Good-read marks (`Set`) — `isGoodRead` / `toggleGoodRead` / `seedGoodRead` / `resetGoodReads`.
- **`useElevate()`**: `elevate(articleId)` → `{ ideaId, existing }` and `unElevate(articleId, ideaId?, existing?)`.
- **`useHighlights()`**: `fetchHighlights`, `createHighlight`, `deleteHighlight`.
- **`useSidebar()`** / **`useCommandPalette()`**: Shared drawer toggle and command-palette open state.
- **`useToast()`**: Success/error toasts rendered by `AppToast.vue`.
- **`useAuth()`**: Session state, sign-in/up/out (sign-out resets per-user client caches).

Each composable returns reactive state and methods. State is shared across all components that call the same composable. (The old `useKeyboardShortcuts`, `useDeckGesture`, and `useSavedArticlesByTag` composables were deleted in the 2026-06 rebuild — keyboard handling now lives in the pages that own it, and drag physics lives in `motion-v` inside `CardStack`.)

Special values that survived the rebuild: `useArticles().fetchArticles(-1)` fetches saved articles, and `useFeeds().feedsByTag` groups untagged feeds under the `'__inbox__'` key (the Sources page renders it as "Inbox").

## Database schema key points

**Feed-Tag Relationship**: Many-to-many through `FeedTag` join table. Feeds can have multiple tags; the Sources room groups feeds by tag.

**Half-life ("the pace", migration `019-feed-half-life.sql`, 2026-08-10)**: `Feed.half_life_hours` (REAL, NULL = default 720h/30d, `-1` = the ∞ pace: never fades, orders by the default) drives the deck's decay mode — unread queries with `decay=true` order by age-in-half-lives (a slow blog's week-old essay ranks with today's news) and **fade** rss articles older than 3 half-lives. Fading is a filter, not a verb: nothing is marked read, the article stays reachable via search and mark-all-read still clears it. This deliberately makes "how many unread" a definitional question — the deck counts what is *currently flowing*, not the backlog (and the header shows "40+" past `DECAY.COUNT_CAP`). Pure logic in `utils/decay.ts`; the Sources "Pace" row button cycles presets via `PATCH /api/feeds/:id`. Found/manual feeds never fade.

**Saved Articles ("the shelf")**: Independent `SavedArticle` table (not a boolean on Article) to support:
- User-specific saved state (multi-user ready)
- Tags on saved articles via `SavedArticleTag`
- Future features like notes

**Highlights ("the yellow pen")**: Independent `Highlight` table (migration `005-highlights.sql`) — one row per marked passage, with `quote`, optional `note`, and plain-text `start_offset`/`end_offset` into the rendered article's `textContent`. `sfl_idea_id` holds the SFL `quote` idea it mirrors to (NULL when SFL failed soft). Independent of the shelf (no `SavedArticle` needed) and does not mark the article read. See [`integrations.md`](integrations.md).

**Good reads ("the star", migration `018-good-reads.sql`)**: Independent `GoodRead` table (`user_id, article_id, created_at, UNIQUE(user_id, article_id)`) — like `Highlight`, deliberately independent of the shelf: an article can be a good read without being saved, and unsaving never clears the mark. Written by the star at the end of the reader; listed by `/good-reads`.

**Interest score** (`Article.interest`, migration `021-article-interest.sql`, 2026-09-17): REAL 0..2, NULL = unscored. Filled by `POST /api/internal/score-interest` via TypeSafe Jev (see [`interest-score.md`](interest-score.md)). Feeds the personal taste model as a complementary editorial blend and acts as the decay fallback when `taste_score` is NULL.

**Personal taste model & cross-source dedup** (migration `023-personal-taste-and-capture.sql`, 2026-12-08): `TasteProfile` (`user_id PRIMARY KEY, model_json, stats_json, overrides_json, morning_threshold, trained_at`) holds each user's transparent regularized log-odds model trained from Reader stars (`GoodRead`), highlights, saves, elevates, deep reads (`read_progress >= 0.25`), explicit skips (`Article.skipped_at`), triage skips, fades, and (for personal accounts) recent SFL saves. `Article.taste_score` (0..100) and `Article.taste_reasons` (JSON `"why this surfaced"` tags) are computed synchronously at ingest/sync time and refreshed by `POST /api/internal/train-taste` (`reader-train-taste.timer`) or `/taste`. Cross-source duplicates across RSS, Found, newsletters, and YouTube fold into one canonical row (`canonical_article_id` points to the winner; `also_in` JSON lists the folded sources and boosts the winner's score).

**Discover tables** (migration `016-discover.sql`): `DiscoverCandidate` (per-user candidate feeds found in subscriptions' blogrolls; status lifecycle `unresolved → unprobed → candidate` with terminals `dismissed`/`subscribed`/`dead` — terminal rows are **never deleted**, they're the dedupe fence that stops a re-crawl resurrecting them; `UNIQUE(user_id, site_host)`), `DiscoverEdge` (who recommends it — recommender count is the ranking; migration `017` made `feed_id` nullable and added `source`/`label`, so an edge is either one of the user's feeds (blogroll graph) or a labeled external source like `hn-frontpage`/`sfl-saves` — labeled edges have NULL `feed_id`, which the UNIQUE constraint can't dedupe, so the ingest endpoint dedupes them in code), and `DiscoverCrawl` (per-feed crawl bookkeeping for the ≥7-day re-crawl floor). See "Discover (blogroll graph)".

**Cascading Deletes**: All user data cascades on user deletion. Deleting a feed cascades to articles, saved articles, and highlights.

Full schema: `database/d1-schema.sql`. Incremental changes are numbered files under
`database/migrations/`, applied by CI before every deploy — see the root `AGENTS.md`
under "Deployment".
