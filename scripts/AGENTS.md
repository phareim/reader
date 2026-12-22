# Sleeper-side scripts and timers

These run on the **Sleeper host only**, not in the Worker. Each reads Reader
credentials from `~/.config/reader/env` (`READER_API_URL` + `READER_MCP_TOKEN`).
systemd **user** timers (`Persistent=true`) are vendored under `scripts/systemd/`.

`journalctl --user -u <name>` to tail; `systemctl --user start <name>.service` to run now.

## The Found feed and its collector seam

A push-only feed (`Feed.kind='found'`, `is_active=0`) that collects bookmarks/saves from social sources and other collectors. It behaves like any other feed (its unread articles flow into the main Deck and it lists under Sources) **and** has a dedicated **Found** tab in `BottomBar` (`pages/found.vue` → a `DeckScreen` scoped to the Found feed; the five verbs work, so swipe-up elevates a found item straight into SFL).

- **Reader stays source-agnostic.** Source-specific logic lives in per-source collectors that normalize each item and POST to `/api/ingest` — except the four linked sources, which the Worker syncs itself (below). Adding a new source = a new collector, zero Reader changes. `Article.source` records per-item origin (`'x-bookmark'`, `'bluesky'`, `'reddit'`, `'sleeper-articles'`, …). Two active Sleeper-side collector scripts remain installed (`bluesky-bookmark-sync.mjs` and `sleeper-articles-sync.mjs`); each reads Reader creds from `~/.config/reader/env` (`READER_API_URL` + `READER_MCP_TOKEN`).

The four **linked sources** (X, Reddit, Hacker News, GitHub) are Worker-side instead —
see [`../docs/architecture/linked-sources.md`](../docs/architecture/linked-sources.md).

## Collectors

- **Bluesky collector**: `scripts/bluesky-bookmark-sync.mjs`. Lowest-friction — free app password, no OAuth dance, no per-call cost. Opens/refreshes an AT Protocol session (`createSession`/`refreshSession`), pages newest-first through native bookmarks (`app.bsky.bookmark.getBookmarks`), renders each from the hydrated `postView` (text + images + quoted post + link card, no extra fetches), POSTs as `source=bluesky` with `externalId` = the post `at://` URI. Config in `~/.config/bluesky/{env,token.json,state.json}` — `env` holds `BLUESKY_IDENTIFIER`, `BLUESKY_APP_PASSWORD`, optional `BLUESKY_PDS`. Flags: `--dry-run`, `--verbose`, `--max-pages N`.
- **Sleeper Articles collector**: `scripts/sleeper-articles-sync.mjs`. Mirrors the Sleeper Articles service (`~/chat/articles` — the SFL-bookmark extraction pipeline on `127.0.0.1:3003`) into Found. Reads *one already-extracted article → one card*: pages the articles list newest-first (`GET /?status=ready&cursor=…`, cursor pagination via `next_cursor`/`has_more`), stopping once a page is not entirely new (bounded by `--page-size`/`--max-pages`/`--max-items`), then fetches each new item's full doc (`GET /:id` — the list view strips `content_md`) and renders **by kind**: `article`/`digest` bodies via a vendored dependency-free Markdown→HTML converter (`mdToHtml`, since `marked` isn't a Reader dep; `inline()` covers `_underscore emphasis_` only when whitespace-flanked, so snake_case and URL underscores survive), `video` as a thumbnail+link card, `post` as an X-style card from `doc.post_data`. **Post media branches on `m.type`** (`mediaBlock`): photos become `<img>`, video/animated_gif become a real `<video controls playsinline preload="metadata" poster>` pointing at the mp4 the Articles service already picked — `XMedia.url` is the *highest-bitrate mp4* for video, so rendering it as `<img>` yields a permanently broken image. The card lead image (`postLeadImage`) is always a still: a photo's `url` or a video's `poster_url`, never an mp4. POSTs as `source=sleeper-articles` with `externalId=<article id>` (guid `sleeper-articles:<id>`, idempotent). The Articles service requires a Bearer key on every route, so `ARTICLES_API_KEY` is required. **The Articles service already holds hundreds of ready items**, so `--seed` marks the current backlog seen without ingesting (run once to establish a baseline; already done on Sleeper); normal runs then pull only genuinely new articles. Config in `~/.config/sleeper-articles/{env,state.json}` — `env` holds `ARTICLES_API_URL` (default `http://127.0.0.1:3003`) + `ARTICLES_API_KEY` (required; the run stops at start without it). Flags: `--dry-run`, `--verbose`, `--show-html` (print the rendered body + lead image instead of just the title — pair with `--dry-run --ids <id>` to eyeball a rendering change before it ships), `--seed`, `--ids a,b,c` (force-ingest exactly these ids, bypassing paging + the seen-set), `--kinds a,b` (only ingest these kinds; default `READER_SYNC_KINDS` from the env file, else all — filtered items are marked seen, and the filter applies to `--ids` force pushes too, so a starred non-matching article is dropped like any other), `--page-size N`, `--max-pages N`, `--max-items N`. **The host env file sets `READER_SYNC_KINDS=digest`** (verified 2026-09-24) — only digest cards (obsession brief, morning brief, X vibe cards) reach Found; the article/video/post mirror and the starred force-push are off. Remove the line to resume full mirroring (the meanwhile backlog stays seen, so no flood). **Source pass-through:** `--sources a,b` / `READER_SYNC_SOURCES` lets articles whose `source` matches bypass the kind filter; the host env sets `READER_SYNC_SOURCES=share`, so deliberate saves from the iOS share sheet (the SleeperShare extension POSTs the url to the Articles service with `source: "share"`) reach Found once extracted, while the SFL mirror stays digest-only. **Digests rebuild in place:** a `digest` row is upserted upstream (`POST /digest` is idempotent per ISO week), so a re-push carries a *rewritten* essay under an id Reader already knows — those cards go out with the ingest `replace: true` flag (rebuilt body, back to unread), counted as `rebuilt` in the run summary. Every other kind is immutable once ready, so its re-send stays a no-op. The Sunday obsession brief is the only producer today (`byline: 'Sleeper · obsession brief'` → card author; summary = the week's top cluster labels; url falls back to the article's public `content_url`, since a digest's own url is the synthetic `sleeper://digest/<key>`). **Push-on-ready:** the Articles service also triggers this collector itself — on ready-transitions, on `starred: true` PATCHes (the "best content" signal; `--ids` reaches even seeded-out backlog items), and on digest upserts — via `~/chat/articles/src/services/reader-push.ts` (debounced 45s, killswitch `READER_PUSH_ENABLED`); both that spawn and the systemd unit take `flock ~/.config/sleeper-articles/.lock` so runs serialize instead of racing on `state.json`, and the 08/20:20 timer stays as the safety net. Note this partly overlaps upstream sources: these articles originate from SFL bookmarks, and Reader's swipe-up elevate writes *back* to SFL — dedup is by guid, but the same X post can appear both as an `x-bookmark` card and a `sleeper-articles` `post` card.

## Schedules

Every unit is vendored under `scripts/systemd/`; whether it runs depends on whether it is installed on Sleeper.

| Installed timer (runs) | Script |
|---|---|
| `reader-sync-stale.timer` (every 10 min) | `sync-stale.mjs` |
| `reader-sources-sync.timer` (07/19:30) | `sync-sources.mjs` |
| `reader-score-interest.timer` (every 30 min) | `score-interest.mjs` |
| `reader-train-taste.timer` (05:30 daily + every 3 h) | `train-taste.mjs` |
| `sleeper-articles-sync.timer` (08/20:20) | `sleeper-articles-sync.mjs` |
| `reader-discover-crawl.timer` (every 6 h) | `discover-crawl.mjs` |
| `reader-rest-faded.timer` (03:20) | `rest-faded.mjs` |
| `reader-hn-candidates.timer` (Mon 07:10) | `hn-frontpage-candidates.mjs` |
| `reader-ooh-candidates.timer` (Wed 07:15) | `ooh-directory-candidates.mjs` |
| `bluesky-bookmark-sync.timer` (07/19:40) | `bluesky-bookmark-sync.mjs` |

- **Full reference + native-app integration spec**: [`docs/found-feed.md`](../docs/found-feed.md).

## Discover candidate collectors

The crawl itself is Worker-side ([`../docs/architecture/discover-crawl.md`](../docs/architecture/discover-crawl.md)).

- **More sources** (beyond the blogroll graph): collectors normalize their finds and POST to `POST /api/discover/candidates` — Reader stays source-agnostic, exactly like the Found feed's collector seam. `scripts/hn-frontpage-candidates.mjs` (weekly `reader-hn-candidates.timer`, Mon 07:10): one Algolia HN API call for 30 days of front-page stories → domains with ≥3 appearances (capped 20, big-media/platform hosts excluded) → source `hn-frontpage`, label "Hacker News front page". `scripts/feed-candidates.mjs` (the monthly SFL-saves miner) also pushes its shortlist (only candidates with a working feed) as source `sfl-saves`, label "Your SFL saves" — `--no-push` opts out; it still never auto-subscribes. `scripts/ooh-directory-candidates.mjs` (weekly `reader-ooh-candidates.timer`, Wed 07:15): mines [ooh.directory](https://ooh.directory) (Phil Gyford's hand-curated ~2,400-blog directory) — a hand-written `TAG_CATEGORIES` map in the script turns the user's feed tags into directory categories, a round-robin cursor covers 3 categories per run, entries quiet >365 days are skipped, and each new blog's "More info" page is scraped for the exact RSS URL so candidates POST **with `feedUrl`** and skip the expensive resolve stage; seen-set + cursor persist in `~/.config/reader/ooh-state.json`; polite scraping (first category page only, ≤20 info pages/run, 400ms delays, honest bot UA). Flags: `--dry-run`, `--verbose`, `--categories a/b,c/d`, `--per-run N`, `--max N`, `--max-age-days N`. Labeled sources render in the via-line just like feed titles (`COALESCE(f.title, e.label)`), and a candidate recommended by both a blogroll and HN ranks `via 2`.

## Feed-candidate report

`node scripts/feed-candidates.mjs` mines the SFL save stream (`~/chat/articles/data/articles.db`) for domains worth subscribing to, weighted by stars, excludes domains already subscribed (via `GET /api/feeds`), and probes survivors for working RSS/Atom feeds. Reader API auth from `~/.config/reader/env` (`READER_API_URL` + `READER_MCP_TOKEN`). Runs monthly via recurring sleeper-task #73 (`DO-PADDLE-CRISPED-CLASP`, cron `0 8 1 * *`), which posts the shortlist as a task comment — it never auto-subscribes. It also pushes candidates with a working feed into `/discover` via `POST /api/discover/candidates` (source `sfl-saves`; `--no-push` opts out). Flags: `--json`, `--min-score N` (default 4), `--no-push`.

## Other scripts

- `scripts/sync-stale.mjs` — trigger for `POST /api/internal/sync-stale` (`reader-sync-stale.timer`, every 10 min)
- `scripts/sync-sources.mjs` — trigger for `POST /api/internal/sync-sources` (`reader-sources-sync.timer`, 07/19:30)
- `scripts/rest-faded.mjs` — trigger for `POST /api/internal/rest-faded` (`reader-rest-faded.timer`, nightly 03:20; marks faded rss articles read)
- `scripts/score-interest.mjs` — trigger for `POST /api/internal/score-interest` (`reader-score-interest.timer`, every 30 min; fills `Article.interest` via TypeSafe Jev — see [`../docs/architecture/interest-score.md`](../docs/architecture/interest-score.md))
- `scripts/discover-crawl.mjs` — five-call stage sequence for the Discover crawl (`reader-discover-crawl.timer`, every 6h)
- `scripts/taste-highlight-backfill.mjs` — mirrors highlights into taste-maker (see [`../docs/architecture/integrations.md`](../docs/architecture/integrations.md))
- `scripts/gen_icon.py` — regenerates the app icon family (see [`../components/AGENTS.md`](../components/AGENTS.md))
- `scripts/backfill-images.mjs` — one-shot maintenance
