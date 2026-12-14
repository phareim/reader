# Composables

Two kinds live here, and the difference matters.

## Global state (`useState`)

Shared across every component that calls them — the app's state layer (documented in [`../docs/architecture/state-model.md`](../docs/architecture/state-model.md)):

- `useArticles` — article list, `unreadArticles`, `fetchArticles`, `loadMoreArticles`, `markAsRead` (optimistic + local unread count adjustment), `markReadLocally`, `recordSkip` (fire-and-forget `POST /api/articles/:id/skip`), `markAllAsRead`, `prefetchArticle`, `warmArticle` (LRU-capped to 5 entries), `loadArticle`, `clearArticles`, plus morning surfacing state (`filteredOutCount`, `hasTasteProfile`, `morningThreshold`, `effectiveSurfaceMode`)
- `useSurfaceMode` — `For you` (`'morning'`) vs `All` (`'all'`) ranking mode preference (`localStorage['reader:surfaceMode']`)
- `useFeeds` — feed list, `feedsByTag`, `ensureFeeds()` (cached per session), `adjustUnreadCount(feedId, delta)`, `resetFeeds()`, `addFeed`, `smartAddFeed`, `deleteFeed`, `refreshFeed`, `syncAll` (paged ≤15 RSS feeds per Worker call), `updateFeedTags`, `updateFeedHalfLife`
- `useTopics` — dynamic topic selection (`GET /api/topics` + `utils/topics.ts`), `ensureTopics()`, `fetchTopics()`, `getSelection(activeSlug?)`, `togglePin(slug)` (`localStorage['reader:pinnedTopics']`), `adjustTopicCounts(tags, delta)`, `resetTopics()`
- `useSavedArticles` — saved article IDs (`Set`), `ensureSavedArticleIds`, `saveArticle`, `unsaveArticle`, `toggleSave`, `resetSavedArticles`
- `useGoodReads` — good-read marks (`Set`), `seedGoodRead`, `toggleGoodRead`, `resetGoodReads`
- `useHighlights` — highlight API client (`fetchHighlights`, `createHighlight`, `deleteHighlight`)
- `useElevate` — SFL elevate API client (`elevate`, `unElevate`)
- `useToast` — global status/error toasts rendered by `AppToast.vue`
- `useAuth` — session state, `signIn`, `signUp`, `signOut` (resets per-user client caches)
- `useViewMode` — deck vs grid preference (`localStorage['reader:viewMode']`)
- `useTextSize` — global root `font-size` scaling (`80%`–`130%`, `localStorage['reader:textSize']`)
- `useReadingComfort` — article prose size (`16px` / `17.5px` / `19.5px`) and column width (`580px` / `660px`), persisted in `localStorage`, driving `--prose-size` and `--measure` from the `Aa` popover
- `useSidebar` — mobile workspace sidebar drawer toggle
- `useCommandPalette` — shared open/close state for `CommandPalette.vue` (driven by `⌘K`/`Ctrl+Shift+P` and the sidebar `Search` button)
- `useHaptics` — iOS haptic tap helper
- `useTtsVoices` — session-cached narrator catalog (`GET /api/tts/voices`: SlopCore active cast + Studio 3 live status + Standard) and persisted preferred voice (`localStorage['reader:ttsVoice']`)

Rule: when using `useState` with a `Set`, always **replace** the Set rather than mutating it — Vue's reactivity doesn't track Set mutations.

## Per-instance surfaces (plain refs)

Created and torn down with one component, holding no global state:

- **`useArticleHighlights(articleId, articleEl)`** — selection → offsets → note overlay → painted `<mark class="hl">`, inline note cards, popover, and removal. Accepts optional preloaded highlights from `GET /api/articles/:id`.
- **`useReadAloud({ articleEl, article })`** — DOM block/sentence-aware chunking (`utils/tts.ts`), sequential 3-chunk lookahead prefetch, one reused `<audio>` element, mid-article narrator switching, clickable scrubber & sentence jump, `playbackRate` (`1.0×`–`1.75×`, persisted in `localStorage['reader:ttsRate']`), `ttsToken` + `AbortController` invalidation, CSS Custom Highlight sentence wash (`tts-reading` + `tts-context`), `ResizeObserver`-tracked margin rail (`activeHighlightRect`), smart user-yielding auto-scroll, and Media Session wiring. **Caller must call `stopReadAloud()` on unmount.**
- **`useReadingProgress(articleId, article)`** — debounced server-side scroll fraction save, flush on hide/unmount, restore on re-entry.
- **`useUndoTimer(timeoutMs?)`** — shared timed undo visibility state used by `CardStack`, `ArticleGrid`, and `pages/shelf.vue`.
- **`useArticleSearch(query, opts?)`** — 250ms debounced, sequence-guarded full-text search against `GET /api/search`.
