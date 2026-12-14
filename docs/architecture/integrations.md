# Outbound integrations

Reader writes to three external systems and reads from one voice service. All four
**fail soft**: unset config means that feature 503s or silently skips, and everything
else keeps working. The last two rows are neighbours that call into Reader.

| Integration | Direction | Config | Failure mode |
|---|---|---|---|
| SFL — elevate | Reader → SFL | `NUXT_SFL_API_URL` + `NUXT_SFL_API_KEY` | 503 + toast, card springs back |
| SFL — highlights | Reader → SFL | same | mark stored locally, `sfl_idea_id = NULL` |
| taste-maker | Reader → taste | `NUXT_TASTE_API_URL` + `NUXT_TASTE_INGEST_KEY` | silent skip, `taste_item_id = NULL` |
| Read aloud (TTS) | Reader → Sleeper → NVIDIA/OpenAI | `NUXT_TTS_API_URL` + `NUXT_TTS_API_KEY` | 503, button fails soft |
| Workbook (thoughts.phareim.no) | workbook → Reader | reads `session` and `User` (incl. `mcp_token`) from this D1; calls `GET /api/saved-articles`, `/api/highlights`, `/api/search`, `/api/articles/<id>` with `X-MCP-Token`; «Legg i Reader» calls `POST /api/articles/manual` then `POST /api/articles/<id>/fetch-fulltext` over a service binding with the visitor's own session cookie | a revoked or regenerated `mcp_token` stops its reads until it picks up the new one |
| journal-mcp | journal-mcp → Reader | `GET /api/auth/session` over HTTP | — |

## Elevate to SFL

The swipe-up verb promotes an article into the SFL idea tracker (sfl.hareim.no), which sleeper-articles polls downstream.

- **Server client**: `server/utils/sfl.ts` — `createPageIdea` / `deleteIdea` against `${NUXT_SFL_API_URL}/api/ideas` with Bearer auth, 10s timeouts, response-shape validation. SFL **dedupes page ideas by URL**: POSTing an existing URL returns `{ existing: true, idea }` instead of creating.
- **Route contract**: `POST /api/articles/:id/elevate` creates the SFL idea, then marks the article read (mirroring `read.patch.ts`) **and records the idea id in `Article.sfl_idea_id` — but only when it created the idea (`!existing`); a pre-existing idea is stored as NULL, since it is not ours to delete**; if the local DB write fails it compensates by deleting the idea it just created (only when `!existing`). Returns `{ success, ideaId, existing }`. `DELETE /api/articles/:id/elevate` takes **no body or params** — it reads `Article.sfl_idea_id` back (scoped to the caller's own article) and deletes that idea, so the delete never trusts a client-supplied id (mirrors `Highlight.sfl_idea_id`; a DELETE body would crash the Worker anyway, as Nitro's cloudflare-module entry only buffers post/put/patch). Present ⇒ ours to delete, so undo needs no `existing` flag. Then marks the article unread and clears the column. (The client's `unElevate` still sends `?ideaId=&existing=` for backward-compat; the server ignores them.)
- **Client semantics**: elevate is **non-optimistic** — `CardStack` holds the card mid-air while SFL answers and springs it back on failure ("Could not reach SFL — card kept"). The deck history entry records `ideaId` + `ideaExisting` so undo can reverse correctly.
- **Config**: `NUXT_SFL_API_URL` (set in `wrangler.toml` `[vars]` for prod, `.env.local` for dev) and `NUXT_SFL_API_KEY` (dev: `.env.local`; prod: `wrangler secret put NUXT_SFL_API_KEY`). When either is missing the endpoints 503 ("SFL is not configured") and the UI fails soft.

## Highlights → SFL

The yellow-pen verb saves a *specific passage* (not the whole article) to SFL as a self-contained `quote` idea. Shares the SFL config above.

- **Anchoring**: a highlight is stored as plain-text `start_offset`/`end_offset` into the rendered article's `textContent` (the processed `sanitizedContent` is deterministic) plus the exact `quote` string. `utils/highlightDom.ts` (pure, jsdom-tested) does the DOM work: `getSelectionOffsets` (selection → offsets), `paintHighlight` (wrap the range in `<mark class="hl" data-hl-id>`, splitting across element boundaries; falls back to `textContent.indexOf(quote)` when offsets drift after the full-text re-render), `unpaint`, `clearHighlights`.
- **Hashtags**: `#words` in the note become **real SFL tags**. `utils/hashtags.ts` (pure, shared client+server): `extractHashtags` (unicode-aware, deduped, lowercased) and `renderNoteHtml` (escape + wrap `#tag` in an accent span for the popover). The `#word` also stays visible in the note text.
- **Server client** (`server/utils/sfl.ts`, alongside the elevate helpers): `createQuoteIdea` posts `{ type:'quote', title:<quote≤120>, summary:note, data:{ text, note, source_url, source_title } }` with **no `url`** (quote dedup is url-scoped; we want many quotes per article). `findOrCreateTag` (GET `/api/tags` match-by-title, else POST a `type:'tag'` idea) + `tagIdea` (POST `/api/connections` `label:'tagged_with'`, swallows the 400 "already exists") follow SFL's tag convention. Both are **best-effort** — a tag failure never fails the highlight.
- **Route contract**: `POST /api/articles/:id/highlights` creates the quote idea, promotes hashtags to tags, then inserts the local `Highlight` row. **Fails soft**: if `getSflConfig` 503s (SFL unconfigured) the mark is still stored locally with `sfl_idea_id = NULL`; any *other* SFL error (network/timeout) is surfaced. If the local insert fails after SFL created the quote, the route deletes that quote again (best-effort, like elevate's compensation): quotes carry no url, so SFL could not dedupe a retry. `DELETE /api/highlights/:id` (id in path — no DELETE body, per the Workers entry) deletes the local row and the SFL idea when one exists.
- **Client semantics**: **non-optimistic** — the page awaits the server id before painting the mark (`saveHighlight` in `pages/article/[id].vue`). Independent of the shelf and does **not** mark the article read.

## Highlights → taste-maker

Personal-account highlights are ALSO mirrored one-way into **taste-maker** (`taste.phareim.no`, `~/github/taste-maker`) as `quote` items — encounter in Reader, refine there. Runs **after** the local row insert (the row id is the idempotency key `reader-highlight:<id>`; taste-maker dedupes on it, so re-sends are harmless).

- **Server client** (`server/utils/taste.ts`): `createQuoteItem` POSTs `{highlight_id, quote, note, source_url, source_title}` to `/api/ingest/highlight`; `deleteQuoteItem` sends the undo, which taste-maker honors only while the item is untouched (no refine wins/losses, no connections). Unlike the SFL mirror, this is **fully best-effort** — never surfaces an error; `Highlight.taste_item_id` (migration `015`) is NULL on a miss.
- **Backfill/repair**: `node scripts/taste-highlight-backfill.mjs` (from this repo on a wrangler-authed host; `--dry-run`/`--force`) mirrors all rows with NULL `taste_item_id` and writes the ids back. First run 2026-07-14: 11/11.
- **Config**: `NUXT_TASTE_API_URL` (wrangler `[vars]`, `https://taste.phareim.no`) + `NUXT_TASTE_INGEST_KEY` (Worker secret = taste-maker's `TASTE_INGEST_KEY`; host copy in `~/.config/taste/env`). Unset ⇒ the mirror silently skips; everything else works.

## Read aloud (TTS)

The "Listen" button at the top of the reader (`pages/article/[id].vue`, key `l`) speaks the article — letting personal accounts pick any active **SlopCore cast member** (Mila Strand, Liv Solberg, George Kane, Brad Mercer, Angie Vale) or the **Standard** voice (NVIDIA **Magpie TTS Multilingual** + **OpenAI `gpt-4o-mini-tts`** for Norwegian).

- **Chain**: browser → `GET /api/tts/voices`, `GET /api/tts/avatar/:handle`, `POST /api/tts` (Worker, session/MCP auth; SlopCore cast + avatars gated behind `isPersonalUser`) → `reader-tts` on Sleeper (Bearer `NUXT_TTS_API_KEY`) → Colab Studio 3 Chatterbox-Turbo (`:8094` over `/tmp/colab-ssh-ltx25.sock`, `$0` cloned voice for English when live) or OpenAI `gpt-4o-mini-tts` (Norwegian + automatic per-character fallback when Studio 3 sleeps) or NVIDIA Magpie (Standard default).
- **`reader-tts` service** (`tts/` in this repo, Sleeper-only): Python/Flask + `nvidia-riva-client`, PM2 name `reader-tts`, port 3015, proxied at `sleeper.phareim.no/reader-tts/`. Reads `/mnt/HC_Volume_105036150/petter/slopcore-data/slopcore.sqlite` strictly read-only, caches 128×128 WebP portraits and synthesized MP3 chunks (200 MB LRU) in `/mnt/HC_Volume_105036150/petter/reader-tts-cache`. See `tts/README.md`.
- **Client semantics**: `extractArticleBlocks` + `buildReadAloudPlan` (`utils/tts.ts`) splits the rendered DOM by block and sentence (`≤260` chars for SlopCore voices so Chatterbox stays in its sweet spot and time-to-first-word stays ~1–2 s). Chunk 0 synthesizes immediately while a sequential lookahead loop buffers up to 3 chunks ahead. One reused `<audio>` element keeps iOS's gesture unlock valid across chunks; `ttsToken` + `AbortController` invalidate stale work on stop, seek, voice switch, or unmount.
- **Player, feedback & sentence follow**: clicking `Listen` opens `ReaderListenPopover` (cast portraits, live `SlopCore live` / `Cloud studio` indicator, Standard fallback). Starting a narrator opens `ReadAloudBar` immediately with a spinning avatar ring, `"Preparing <Name>'s voice…"` status, and shimmering scrubber; once audio lands, a brief `"Ready"` pulse settles into a dual-layer interactive scrubber (buffered vs played), tabular elapsed/total duration, playback speed (`1.0×`–`1.75×`), and an inline upward narrator switcher. While speaking, the exact active sentence is subtly washed via `::highlight(tts-reading)` (plus faint `::highlight(tts-context)`), paired with a slender `.tts-reading-rail` in the left margin (`ResizeObserver`-tracked). Smooth auto-scroll keeps the active sentence in the calm reading band, yields politely if the user scrolls manually (offering a `"Follow"` pill to snap back), and supports click-to-jump on any sentence.
- **Config**: `NUXT_TTS_API_URL` (wrangler `[vars]`, `https://sleeper.phareim.no/reader-tts`) + `NUXT_TTS_API_KEY` (Worker secret = `READER_TTS_KEY` on Sleeper). Unset ⇒ `/api/tts` 503s and `/api/tts/voices` falls back to Standard.
