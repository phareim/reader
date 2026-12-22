# Feed parsing

`server/utils/feedParser.ts`, `feedImage.ts` and `resolveContentUrls.ts`.

**Feed Parsing**: Use `parseFeed()` from `server/utils/feedParser.ts` (wraps `@extractus/feed-extractor`). Feed favicons come from Google's S2 favicon service (`https://www.google.com/s2/favicons?domain=…`) derived from the feed's domain — never Unsplash. Lead images come from `extractImageUrl()` in `server/utils/feedImage.ts` (pure, unit-tested): image enclosure → media:content/media:thumbnail (incl. inside YouTube's media:group) → itunes:image → first `<img>` in the body. feed-extractor parses XML with fast-xml-parser, so element attributes arrive as `@_url`/`@_type`/`@_href` and repeated elements as arrays — never read the xml2js `$.url` shape.

**Feed Sync**: Use `syncSingleFeed()` from `server/utils/feedSync.ts` for syncing a single feed (shared by both `/api/sync` and `/api/feeds/:id/refresh`).

**Tag Operations**: Use `getOrCreateTag()` from `server/utils/tags.ts` for get-or-create tag pattern (shared by feed tags, saved article tags, and manual article endpoints).

**Comic/image-led feeds**: feed-extractor's `normalization` **strips HTML from the entry body**, so feeds without `content:encoded` (xkcd, SMBC, Oglaf — RSS `description` or Atom `content`/`summary` only) would lose their `<img>` at sync time and fall through to the (hopeless) full-text path. `parseFeed` captures the raw markup via `getExtraEntryFields` (`descriptionHtml`, with `rawEntryText` handling fast-xml-parser's `{'#text': …}` shape) and prefers it over the normalized description, so a comic card carries its comic straight from the feed.

**Relative URLs in RSS bodies**: publisher HTML in `content:encoded`/`descriptionHtml` frequently carries root- or document-relative `img`/`a` URLs, which break once stored verbatim and rendered on `reader.phareim.no`'s origin. `server/utils/resolveContentUrls.ts` (pure, unit-tested) rewrites `a[href]`/`img[src]`/`[srcset]` to absolute via `new URL(value, base)`; `parseFeed` runs it over the raw body before storing (`base` = the entry's own link, else the feed's site URL, else the feed URL) and passes the same `base` into `extractImageUrl()`'s content-`<img>` fallback (`server/utils/feedImage.ts`). The full-text Readability path (`extractContent.ts`) uses the same shared util post-parse (Readability's own `_fixRelativeUris` only covers `img`/`a`/`media` attributes it recognizes on the *pre-parse* DOM; ours is the belt-and-braces pass on the serialized output).

Known gap: a small number of LessWrong posts (MathJax-heavy) still carry relative URLs because a linkedom re-parse exceeds the Worker CPU limit; a regex-based `src=`/`href=` rewrite would fix them. `POST /api/internal/backfill-relative-urls` (Bearer `NUXT_CRON_KEY`, `?afterId=`/`?limit=`) is the repair tool.
