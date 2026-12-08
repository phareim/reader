# Pages (rooms and reader)

Navigation lives in `WorkspaceSidebar.vue` (persistent `232px` rail on desktop `>960px`, slide-in drawer on `≤960px`) and `BottomBar.vue` (mobile-only `≤960px`): **Deck** (`/`), **Found** (`/found`, shown when a Found feed exists), **Shelf** (`/shelf`), **Sources** (`/sources`), plus library rooms **Highlights** (`/highlights`), **Good reads** (`/good-reads`), **Discover** (`/discover`), and **Search** (`/search`). Every room uses Juice's sticky `56px` frosted `.topbar`.

Components these compose: [`../components/AGENTS.md`](../components/AGENTS.md). Pure logic: [`../utils/AGENTS.md`](../utils/AGENTS.md).

## The pages

- `pages/index.vue` — mounts `<DeckScreen />` with no props
- `pages/[tag].vue` — tag-scoped deck (`/TAG-NAME`, ASCII case-insensitive); SSR answers 404 for unknown tags
- `pages/feed/[id].vue` — feed-scoped deck (`/feed/:id`); resolves feed title via `useFeeds().ensureFeeds()`
- `pages/found.vue` — Found feed deck (`kind='found'`), empty state when no Found items exist yet
- `pages/article/[id].vue` — Juice long-form reading canvas: `ReaderTopbar` (with `Aa` comfort popover + GPU `scaleX` progress rail), `Roboto` 500 `38px` title, metadata + reading time, optional lead figure (when body has no `<img>`), `Roboto` 300 prose, automatic full-text upgrade for thin/truncated RSS bodies (reusing `content` directly from `POST /fetch-fulltext` without a second `GET`), inline highlight `.note-card`s + `HighlightPopover` + `HighlightNoteOverlay`, `ReaderEndFlow` (primary lime `Mark as read`, `Save to Shelf`, `Good read`, X / Threads share, and `Up next in Deck` card), `ReadAloudBar` (with `1.0×`–`1.75×` playback speed), and `RsvpOverlay`. Uses `useArticleHighlights`, `useReadAloud`, `useReadingProgress`, and batched highlights from `GET /api/articles/:id`.
- `pages/shelf.vue` — saved articles with flat tag filter chips, `Continue reading` cards with lime progress bars, reading time, swipe-left-to-archive (`commitRow` + `UndoToast`), and `Remove`
- `pages/sources.vue` — smart-add URL form (`add-smart`, `FeedPickerOverlay`, `SaveArticleOverlay`), global `A−`/`A+` text scale, tag-grouped feed cards with collapsible `···` verbs (`Sync`, `Mark read`, `Tags`, `Pace`, `Delete`), feed health notes, Linked sources (X / Reddit / HN / GitHub), and account footer. Uses shared `RESERVED_ROUTES` from `utils/routes.ts`.
- `pages/discover.vue` — blogroll-graph recommendations (`via N sources`, stale quiet note, per-row `Add` and `Dismiss`, `Look now` trigger)
- `pages/highlights.vue` — commonplace book with `#tag` filter chips (`Array.from(set)` — never `[...set]` in SFC scripts due to `vue3-jest` downleveling), Juice `.hl` quote wash, `.note-card` notes, `In SFL` badge, and `Remove`
- `pages/good-reads.vue` — starred articles list with `Remove`
- `pages/taste.vue` — transparent personal taste room (`/taste`): signal counts, morning feed selectivity (`Relaxed 42+` / `Balanced 52+` / `Focused 62+`), live top morning picks preview, manual keyword boost/mute rules, feed affinity with Boost/Mute toggles, learned keywords & SFL themes, writers, SFL domains, and `Retrain now` trigger
- `pages/search.vue` — full-text search powered by `useArticleSearch` (`GET /api/search`, 250ms debounce + sequence guard)
- `pages/login.vue` — dark sign-in/sign-up card (hands over to `auth.phareim.no` on web, local form in PWA / `?direct=1`; backslash-safe redirect validation via `utils/authLogin.ts`)
- `pages/mcp-settings.vue` — Claude Desktop MCP token management (`useToast()`, one-time token display — `/api/user/mcp-config` never re-exposes the plaintext token)

## Keyboard shortcuts

Each page owns its handler (ignoring modifier keys except Shift, and ignoring input/textarea/contentEditable focus). Global chord: `⌘K` / `Ctrl+Shift+P` opens `CommandPalette.vue`.

**Deck (`DeckScreen.vue`)**:
- `←` / `x` / `e` — Mark read; `→` — Save to Shelf; `↑` — Elevate to SFL; `↓` / `j` — Skip to back; `k` — Retreat previous card; `o` / `Enter` — Open reader; `u` — Undo; `Shift+R` — Sync; `/` — Search; `?` — Help overlay
- Grid mode: horizontal card swipes (`←` read, `→` save), `u` undo, `Shift+R` sync, `/` search, `?` help

**Reader (`pages/article/[id].vue`)**:
- `Esc` / `Backspace` — Back (or close popover / stop read-aloud); `r` / `x` / `e` — Mark read and advance to next unread; `j` / `k` — Next / previous unread; `s` — Save to Shelf; `Shift+E` — Elevate; `o` / `v` — Open original; `g` — Toggle Good read; `h` — Highlight selection; `w` — Speed-read (RSVP); `l` — Listen (Read aloud; while active: `Space` pause/resume, `←`/`→` skip passage, `Esc` stop)
