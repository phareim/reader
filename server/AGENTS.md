# Server (Nitro API + server utils)

Nitro routes on the Cloudflare Workers runtime: `server/api/` is the REST surface,
`server/utils/` the shared helpers. This file holds what breaks things when you don't
know it; the rest is in `docs/architecture/`.

| Working on | Read |
|---|---|
| What a route does, its shapes and limits | [`api-routes.md`](../docs/architecture/api-routes.md) |
| Sessions, login for the other apps, invites, rate limits, CSRF, SSRF | [`auth.md`](../docs/architecture/auth.md) |
| Feed parsing, lead images, relative URLs, comics | [`feed-parsing.md`](../docs/architecture/feed-parsing.md) |
| Full-text extraction and when it may overwrite a body | [`fulltext.md`](../docs/architecture/fulltext.md) |
| `/api/img` | [`image-proxy.md`](../docs/architecture/image-proxy.md) |
| X, Reddit, HN and GitHub syncs | [`linked-sources.md`](../docs/architecture/linked-sources.md) |
| Collectors that run on Sleeper | [`../scripts/AGENTS.md`](../scripts/AGENTS.md) |
| Mail to reader@phareim.no | [`email-ingest.md`](../docs/email-ingest.md) |
| Interest score, Discover crawl, Anthropic bridge | [`interest-score.md`](../docs/architecture/interest-score.md), [`discover-crawl.md`](../docs/architecture/discover-crawl.md), [`anthropic-bridge.md`](../docs/architecture/anthropic-bridge.md) |
| Per-feed rigs | the `feed-rigs` skill, [`feed-rigs.md`](../docs/architecture/feed-rigs.md) |
| SFL, taste-maker, TTS | [`integrations.md`](../docs/architecture/integrations.md) |
| Schema | [`state-model.md`](../docs/architecture/state-model.md) |

## Database access

- `getD1()` and `getArticleBucket()` (`server/utils/cloudflare`) work only inside a request handler with the Cloudflare runtime, not in a bare Node script. Table names are quoted PascalCase (`"Feed"`, `"Article"`), and every query is scoped by `user_id`.
- D1's `.run()` reports insert metadata under `meta`: read it with `lastRowId()` / `rowsChanged()` from `server/utils/d1Result.ts`, never `result.lastRowId` (always undefined).
- D1 rejects a statement with more than 100 bound parameters: chunk the id list (`knownGuids`, `deleteFtsRows`), or write integers read back from D1 into the SQL past 90 of them. `__tests__/mocks/nitro.ts` enforces the cap.
- D1 counts every `INSERT OR IGNORE` as a write, even a no-op: ask for the known guids first and insert only the rest.
- Storing an article body costs about 3 subrequests and an invocation is capped at 1000, so intake defaults to 100 per sync (`MAX_ARTICLES_PER_FEED`). Fetches to other hosts are capped at about 50 per invocation: that is why the crawl and the scoring run in stages and batches.
- Delete R2 objects in batches (`deleteStoredObjects` in `server/utils/article-content.ts`). `ArticleFts` does not cascade: go through `server/utils/searchIndex.ts`.

## Auth

- `getAuthenticatedUser()` throws 401; `getOptionalUser()` returns null. Both take the session cookie or `X-MCP-Token`. Shape users for responses with `toPublicUser()`.
- `POST /api/internal/*` takes Bearer `NUXT_CRON_KEY` through `requireBearerSecret()`; email ingest has its own key.
- `session`, `User` and the `.phareim.no` cookie are a contract with the sibling apps, which read them from this D1. Reader owns the schema.
- SFL and Ekko are for `NUXT_PERSONAL_EMAILS` (`server/utils/personal.ts`). Read-aloud is open to every signed-in user on purpose; only the SlopCore narrators are personal.
- Fetch a user-supplied URL through `server/utils/safeUrl.ts`, never bare `fetch`.
- `/` and `/login` get no server-side session check: the service worker precaches the `/` shell.

## Things that change together

- The decay SQL at the top of `server/api/articles/index.get.ts`, the same SQL in `rest-faded`, and `utils/decay.ts`.
- Feed inserts go through `addFeedForUser()`, single-feed sync through `syncSingleFeed()`, tags through `getOrCreateTag()`, Found cards through `resolveFoundFeed()`.
- `variants` stays in `X_PARAMS['media.fields']` (`sync-sources.post.ts`), or every X video degrades to its poster.
- X and Reddit rotate refresh tokens: use `ensureFreshCredentials`, which stores the new one at once.

## Parsing and extraction

- feed-extractor uses fast-xml-parser: attributes arrive as `@_url` and repeated elements as arrays, never xml2js's `$.url`. It also strips HTML from the entry body, so `parseFeed` captures the raw markup itself.
- Import `linkedom/worker`, not bare `linkedom`.
- `acceptExtraction` decides whether an extracted body may replace the stored one; never overwrite around it. `kind='found'` articles are never fetched from source.
- Never set `image_url` from Unsplash, and never overwrite a real RSS image.
- `/api/img` checks the session before it reads the edge cache, and never serves SVG from Reader's origin.
