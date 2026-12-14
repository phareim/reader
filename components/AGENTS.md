# Components

The whole surface wears the **Juice dark editorial design system** (`assets/css/juice.css` + `assets/css/main.css` + `config/tufte.preset.cjs`): `#0c0b0d` canvas, `#0d0d0e` / `#141315` / `#1b191c` dark surfaces, `Inter` for UI chrome, `Roboto` 300/500 for reading titles and prose, and a single lime accent (`#d4f851` / `#d5f777`) reserved for active states, reading progress, highlights, and primary reading actions. Real RSS article images stay in full natural color.

Pages that mount these live in [`../pages/AGENTS.md`](../pages/AGENTS.md); pure logic lives in [`../utils/AGENTS.md`](../utils/AGENTS.md).

## Organization

**Shared primitives** (`components/tufte/`, auto-imported without path prefix):
- `MonoLabel.vue` — compact `Inter` 11.5px eyebrow/meta label; `dash` adds Juice's leading `.lime-dot`, `accent` switches to lime ink
- `ActionLabel.vue` — primary button (`accent` → `.btn-primary` lime pill) or secondary button (`.btn-subtle` dark pill); supports `#icon` and `#compact` slots
- `CardFrame.vue` — `.juice-card` dark rounded container (`16px` radius, `1px solid var(--rule-card)`)
- `HairlineRule.vue` — 1px divider (`--rule-main`, or `--rule-quote` with `strong`)
- `FeedFavicon.vue` — feed favicon (`directFaviconUrl` via gstatic faviconV2), hides cleanly on error

**Workspace shell** (`components/`):
- `WorkspaceSidebar.vue` — Juice `232px` sticky desktop navigation rail (`>960px`) & mobile slide-in drawer (`≤960px` via `useSidebar()`): brand mark, `Search ⌘K` button (opens `CommandPalette` via `useCommandPalette()`), primary nav (`Deck`, `Found` when present, `Shelf`, `Sources` with live counts), dynamic `Topics` section (up to 6 ranked/pinned active topics + `All`/`Less` toggle via `useTopics()`), library nav (`Highlights`, `Good reads`, `Taste`, `Discover`), and `Self-hosted` + `MCP` footer
- `TopicBar.vue` — compact horizontal topic strip mounted under the Deck topbar (`All` + dynamic top 6 / pinned topics with soft counts, fresh dots, and `+N` overflow popover with pin toggles)
- `RoomTopbar.vue` — reusable `56px` sticky frosted `.topbar` with mobile menu button
- `BottomBar.vue` — mobile-only (`≤960px`, hidden `>960px` via CSS) frosted dark room switcher (`Deck` / `Found` / `Shelf` / `Sources`); hidden on `/article/*`, `/login`, and signed-out doorstep

**Reader chrome** (`components/reader/`):
- `ReaderTopbar.vue` — sticky `56px` frosted article bar with mobile drawer toggle, `< Deck · N unread`, `Listen` (opens `ReaderListenPopover` for personal accounts, shows active narrator avatar + mini-equalizer while playing), `Speed read`, `Save to Shelf`, `Elevate` (personal only), `Aa` reading comfort toggle, `Open original`, and a GPU `scaleX` lime scroll progress rail
- `ReaderListenPopover.vue` — narrator picker popover listing active SlopCore cast (portraits, voice taglines, `SlopCore live` / `Cloud studio` status) plus Standard fallback and Stop control; used both under `Listen` (`placement="down"`) and inline in `ReadAloudBar` (`placement="up"`)
- `ReaderComfortPopover.vue` — `Aa` popover (`Small 16px / Default 17.5px / Large 19.5px`, `Narrow 580px / Wide 660px`), persisted via `useReadingComfort()`
- `ReaderEndFlow.vue` — primary lime `Mark as read`, secondary `Save to Shelf`, `Good read`, X / Threads share buttons, and Juice's `Up next in Deck` card
- `ReadAloudBar.vue` — floating frosted dark player with narrator avatar + processing spinner ring, `"Ready"` pulse, live spoken-sentence preview, dual-layer clickable buffered/played scrubber, tabular elapsed/total duration, `1.0×`–`1.75×` playback speed, auto-follow toggle + `"Follow"` snap-back pill, inline narrator switcher, and close
- `YouTubePlayer.vue` — click-to-play privacy-enhanced 16:9 YouTube player (`youtube-nocookie.com` iframe loaded only on tap; DOMPurify still forbids all `<iframe>` in article HTML)

**Card deck & Grid** (`components/stack/`, `components/grid/`):
- `DeckScreen.vue` — full deck/grid room with sticky `.topbar`, `For you / All` surfacing toggle (`.surface-toggle`, when a `TasteProfile` exists), segmented `Deck / Grid` toggle (`.view-toggle`), Sync button, desktop triage bar (`Read`, `Skip`, `Elevate`, `Save`), keyboard shortcuts, and signed-out doorstep
- `CardStack.vue` — owns deck state + `motion-v` physics (`DECK` constants in `utils/deck.ts`), peek prefetching (`deckIds[1]`), top-card reader warm-up (`WARM_DWELL_MS = 800`, 5-entry LRU), local unread adjustment on elevate (`markReadLocally`), skip signal firing (`recordSkip` on left/down commits), and shared `useUndoTimer`
- `ArticleCard.vue` — dark editorial deck card (`Roboto` 500 title, quiet `"why this surfaced"` `.taste-pill` tags, natural-color rounded lead image with YouTube video badge when applicable, `Roboto` 300 excerpt, reading time)
- `DeckEmptyState.vue` — caught-up / no-sources / morning-picks-complete card (with `Show all (N)` switch when lower-priority items remain in `All`)
- `UndoToast.vue` — timed lime undo pill centered over `.main`
- `ArticleGrid.vue` — responsive `max-w-5xl` survey grid (1-col phone, 2-col `md`, 3-col `xl`) with stable slot backfilling (`utils/grid.ts`), per-card horizontal swipes (`drag="x"` + `touch-action: pan-y`), infinite scroll, and `Mark all read`
- `MiniCard.vue` — horizontal row card on phones, stacked `16:10` card on larger screens

**Overlays & global chrome** (`components/`):
- `CommandPalette.vue` — global `⌘K` / `Ctrl+Shift+P` (and sidebar `Search` trigger) modal searching articles (`limit=8`), highlights (`limit=5`), and `>` commands
- `RsvpOverlay.vue` — Juice dark frosted speed-read modal with fixed-pivot hairline axis and lime ORP letter
- `HelpOverlay.vue`, `TagEditorOverlay.vue`, `FeedPickerOverlay.vue`, `SaveArticleOverlay.vue`, `HighlightNoteOverlay.vue`, `HighlightPopover.vue`, `AppToast.vue`, `PwaUpdatePrompt.vue`

## Client-side patterns

- **Toast messages**: use `useToast()` (rendered by `AppToast.vue` with always-mounted `sr-only` live regions).
- **Images through the resizing proxy**: `ArticleCard`, `MiniCard`, `ReaderEndFlow`, and `processArticleContent` route remote images through `/api/img?w=…&u=…` (`1080` full, `480` thumb).
- **Reduced motion**: decorative CSS transitions and view transitions are stilled globally in `main.css`; `motion-v` drag physics stay interactive.
- **Test hook classes**: keep semantic classes (`.view-toggle`, `.feed-more`, `.feed-verbs`, `.hl-remove`, `.gr-remove`, `.disc-dismiss`, `.tag-chip`, `.tag-chip-active`, `.suggestion`, `.feed-option`, `.note-mirror`, `.rsvp-stage`, `.rsvp-word`, `.pre`, `.orp`, `.post`) intact — component tests select on them.
