# Linked sources (Worker-side X / Reddit / HN / GitHub)

`POST /api/internal/sync-sources` and the renderers.

Users connect these four on the Sources page ("Linked sources") and the Worker syncs
them itself; they are **not** Sleeper-side collectors (those live in
[`../scripts/AGENTS.md`](../../scripts/AGENTS.md)).

- **Storage**: one row per (user, source) in the `LinkedSource` table (migrations `010` → `011`). OAuth token sets live in a `credentials` JSON column; HN + GitHub carry NULL — favorites/stars are public, linked by username only.
- **Sync**: `POST /api/internal/sync-sources` (Bearer `NUXT_CRON_KEY`, `reader-sources-sync.timer` at 07/19:30) dispatches per source: refresh-if-near-expiry (X **and Reddit rotate refresh tokens** — rotations persist to D1 immediately; this endpoint is the credentials' only refresher), page newest-first (X 10/page ≤5 pages; Reddit 50/page ≤5; HN 30/page ≤2; GitHub 30/page ≤2), stop once a page isn't all-new (D1 guid check, no local seen-set: `x-bookmark:<id>` / `reddit:<fullname>` / `hn-favorite:<id>` / `github-star:<repo id>`), render, insert into that user's Found feed. A failing source records `last_error` on its row and never blocks the others (GitHub's unauthenticated API allows 60 req/h per Worker-egress IP — a 403 burst lands in `last_error` and the next run retries).
- **Renderers** (pure, unit-tested): `server/utils/xRender.ts` — quoted/reply context + native X Articles with the heading heuristic, and `mediaBlock`, which renders video/animated_gif as a real `<video controls poster>` off the highest-bitrate `video/mp4` entry in `media.variants` (falling back to the still when only HLS is offered). **`variants` must stay in `X_PARAMS['media.fields']`** in `sync-sources.post.ts` — without it there is no mp4 to play and every video degrades to its poster. Lead/cover images use `mediaUrl`, which returns a still (`preview_image_url` for video) and never an mp4. `server/utils/redditRender.ts` — t3 posts + t1 comments from the raw_json=1 listing, ported from the never-enabled `scripts/reddit-saved-sync.mjs`. `server/utils/hn.ts` — favorites-page id scrape + Firebase item hydration. `server/utils/githubStars.ts` — starred-repo cards from the `star+json` listing, `starred_at` as the card date, owner avatar as the image.
- Reddit calls all carry the required `User-Agent` (`REDDIT_UA` in `server/utils/redditOauth.ts`); GitHub ones likewise (`GITHUB_UA`).
- **Who may link**: every signed-in user. X bills Petter ~$0.005/post; Reddit, HN and GitHub are free.
- `scripts/x-bookmark-sync.mjs` is the retired Sleeper-side X collector, kept for reference; its timer is not installed.
- **Config**: `NUXT_X_CLIENT_ID` + `NUXT_REDDIT_CLIENT_ID` (wrangler `[vars]`) with `NUXT_X_CLIENT_SECRET` + `NUXT_REDDIT_CLIENT_SECRET` (Worker secrets); redirect URIs `https://reader.phareim.no/api/auth/{x,reddit}/callback` must be registered on the respective apps. A missing pair fails soft — that source's row is hidden.
