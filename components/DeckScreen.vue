<template>
  <!--
    Clip at the viewport, not at the centered reading column: dragged cards
    must stay visible all the way to the screen edge. The fixed shell still
    contributes no document height; grid mode scrolls inside its own scroller.
  -->
  <div class="fixed inset-0 overflow-hidden">
  <main
    class="absolute inset-0 mx-auto flex max-w-xl flex-col overscroll-none px-4 pt-4"
    style="padding-bottom: calc(4.5rem + env(safe-area-inset-bottom));"
  >
    <header class="flex items-baseline justify-between gap-3 pb-3">
      <MonoLabel dash class="min-w-0 truncate">{{ props.title ?? props.tag ?? 'The Reader' }}</MonoLabel>
      <span v-if="!signedOut" class="flex shrink-0 items-baseline gap-3 whitespace-nowrap">
        <ClientOnly>
          <span class="flex items-baseline gap-1.5" role="group" aria-label="View mode">
            <button
              class="view-toggle tap-pad--y font-mono uppercase"
              :class="viewMode === 'deck' ? 'border-b border-ink text-ink' : 'border-b border-transparent text-mute'"
              :aria-pressed="viewMode === 'deck'"
              @click="setViewMode('deck')"
            >Deck</button>
            <span class="view-toggle text-mute">/</span>
            <button
              class="view-toggle tap-pad--y font-mono uppercase"
              :class="viewMode === 'grid' ? 'border-b border-ink text-ink' : 'border-b border-transparent text-mute'"
              :aria-pressed="viewMode === 'grid'"
              @click="setViewMode('grid')"
            >Grid</button>
          </span>
        </ClientOnly>
        <MonoLabel class="inline-flex items-center gap-1" :aria-label="`${headerCount} unread`">
          {{ softCount(headerCount) }}
          <svg
            class="h-3 w-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
        </MonoLabel>
      </span>
    </header>
    <HairlineRule desk />

    <div class="relative min-h-0 flex-1 py-4">
      <ClientOnly>
        <!-- Signed out: a calm doorstep instead of an inexplicably empty deck.
             Gated on `checked` so it never flashes during the session fetch. -->
        <div v-if="signedOut" class="flex h-full flex-col items-center justify-center gap-6 text-center">
          <p class="max-w-xs italic leading-relaxed text-mute">
            A calm reader for your feeds, saved articles, and highlights.
          </p>
          <ActionLabel accent @click="goLogin">Sign in</ActionLabel>
        </div>
        <template v-else-if="loaded">
          <CardStack
            v-if="viewMode === 'deck'"
            ref="stack"
            :articles="deckArticles"
            :can-elevate="personal"
            :no-feeds="!props.tag && !props.feedId && feedsLoaded && feeds.length === 0"
            @count="unreadCount = $event"
          />
          <ArticleGrid
            v-else
            ref="grid"
            :articles="gridArticles"
            :has-more="hasMore"
            :loading-more="loadingMore"
            :marking-all="markingAll"
            @load-more="loadMoreArticles"
            @mark-all-read="markAllRead"
          />
        </template>
        <div v-else class="flex h-full items-center justify-center">
          <MonoLabel dash>Loading&hellip;</MonoLabel>
        </div>
      </ClientOnly>
    </div>

    <HelpOverlay :open="helpOpen" :mode="viewMode" @close="helpOpen = false" />
  </main>
  </div>
</template>

<script setup lang="ts">
import type { Article } from '~/types'
import { softCount } from '~/utils/decay'

const props = defineProps<{ tag?: string; feedId?: number; title?: string }>()
const emit = defineEmits<{ notFound: [] }>()

const { fetchArticles, loadMoreArticles, unreadArticles, articles, total, hasMore, loadingMore, markAllAsRead } = useArticles()
const { fetchSavedArticleIds, savedArticleIds } = useSavedArticles()
const { syncAll: syncFeeds, refreshFeed, feeds, ensureFeeds, fetchFeeds } = useFeeds()
const { viewMode, setViewMode } = useViewMode()
const { personal, loggedIn, checked, fetchSession } = useAuth()

// "Definitely signed out" (session check done, no user) — drives the
// doorstep state and hides the deck chrome that only makes sense signed in.
const signedOut = computed(() => checked.value && !loggedIn.value)
const goLogin = () => navigateTo('/login')
const { showSuccess, showError } = useToast()

const stack = ref()
const grid = ref()
const syncing = ref(false)
const helpOpen = ref(false)

// SNAPSHOT, deliberately not the live `unreadArticles` computed: markAsRead
// optimistically flips isRead, which would shrink a computed deck on every
// read-swipe, retrigger CardStack's refill watcher, and wipe the deck +
// undo history mid-session. The deck refills only on load, explicit sync,
// and returning from the grid (all explicit boundaries).
const deckArticles = ref<Article[]>([])
const unreadCount = ref(0) // kept live by CardStack's @count emit
const loaded = ref(false) // gate CardStack so its empty state never flashes pre-fetch
const feedsLoaded = ref(false) // gate the zero-feeds empty state the same way

// The grid, by contrast, binds the LIVE list: a card marked read or saved
// SHOULD leave a survey view, and undo re-inserts it automatically. Saved
// articles are filtered too because the server excludes them (excludeSaved),
// so a saved (right-swiped) card must not linger.
const gridArticles = computed(() =>
  unreadArticles.value.filter((a) => !savedArticleIds.value.has(a.id)) as Article[]
)

// Grid header count: the server total minus everything fetched-then-consumed
// locally — honest about unfetched pages, live as cards leave. Clamped so a
// stale total can never undercount what is actually on screen.
const gridCount = computed(() => {
  const consumed = articles.value.length - gridArticles.value.length
  return Math.max(gridArticles.value.length, total.value - consumed)
})
const headerCount = computed(() =>
  viewMode.value === 'deck' ? unreadCount.value : gridCount.value
)

function refillDeck() {
  deckArticles.value = [...unreadArticles.value] as Article[]
}

// Re-snapshot when returning from the grid so grid verbs (reads/saves) are
// reflected in the deck — same explicit-boundary rule as load and sync.
watch(viewMode, (mode) => {
  if (mode === 'deck' && loaded.value) refillDeck()
})

const loadArticles = () => fetchArticles(props.feedId, undefined, props.tag)

onMounted(async () => {
  // Signed out (the doorstep on `/`): don't ask the protected APIs for a
  // deck nobody can see. On the gated decks SSR's login gate has settled
  // `checked` already; on `/` this shares useAuth's in-flight check.
  if (!checked.value) await fetchSession()
  if (signedOut.value) return
  let is404 = false
  try {
    await Promise.all([loadArticles(), fetchSavedArticleIds()])
    refillDeck()
  } catch (err: any) {
    if (err?.statusCode === 404) { is404 = true; emit('notFound') }
  } finally {
    if (!is404) loaded.value = true
  }
  // Best-effort, after the deck: only needed to tell "no sources yet"
  // apart from "all caught up" in the empty state. Reuses cached feeds.
  ;(ensureFeeds ?? fetchFeeds)().catch(() => {}).finally(() => { feedsLoaded.value = true })
})

// On a feed-scoped deck, sync just that feed — but only when we know it's a
// pull feed (found/manual are push-only). Unknown or push-only ⇒ full sync,
// the pre-existing behavior.
const scopedSyncFeed = computed(() => {
  if (props.feedId == null) return null
  const feed = feeds.value.find((f) => f.id === props.feedId)
  return feed && (feed.kind ?? 'rss') === 'rss' ? feed : null
})

async function syncAll() {
  if (syncing.value) return
  syncing.value = true
  const scoped = scopedSyncFeed.value
  try {
    if (scoped) await refreshFeed(scoped.id)
    else await syncFeeds()
    await loadArticles()
    refillDeck()
    showSuccess(scoped ? 'Feed synced' : 'Feeds synced')
  } catch (err: any) {
    if (err?.statusCode === 404) { emit('notFound'); return }
    showError('Sync failed')
  } finally {
    syncing.value = false
  }
}

// The grid's bottom "Mark all read": marks the whole current scope (feed,
// tag, or everything) read server-side — past unfetched pages too — then
// refetches so the grid and header count settle honestly.
const markingAll = ref(false)
async function markAllRead() {
  if (markingAll.value) return
  markingAll.value = true
  try {
    const res = await markAllAsRead(props.feedId, props.tag)
    await loadArticles()
    refillDeck() // keep the deck snapshot honest for a later toggle back
    const n = res?.markedCount ?? 0
    showSuccess(n === 1 ? '1 article marked read' : `${n} articles marked read`)
  } catch {
    showError('Could not mark all read')
  } finally {
    markingAll.value = false
  }
}

// Deck keyboard verbs. Shift is deliberately NOT in the modifier guard:
// '?' requires shift, and shift+R is the sync-all chord.
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.target instanceof HTMLElement && e.target.isContentEditable) return
  if (helpOpen.value && e.key === 'Escape') {
    helpOpen.value = false
    return
  }
  if (viewMode.value === 'grid') {
    // Grid mode: vertical belongs to scrolling — arrows and o/Enter stay
    // native (no preventDefault), there is no top card for them to act on.
    if (e.key === 'u') {
      grid.value?.undo()
    } else if (e.key === '?') {
      helpOpen.value = !helpOpen.value
    } else if (e.key === 'R' && e.shiftKey) {
      syncAll()
    } else if (e.key === '/') {
      e.preventDefault()
      navigateTo('/search')
    }
    return
  }
  // x / e / j / k mirror the mail-reader idiom: x and e (Gmail's archive)
  // read (←), j skips forward (↓), k brings the previous card back (the
  // inverse rotation).
  const map: Record<string, string> = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    x: 'left', e: 'left', j: 'down',
  }
  if (map[e.key]) {
    e.preventDefault()
    stack.value?.commit(map[e.key])
  } else if (e.key === 'k') {
    stack.value?.retreat()
  } else if (e.key === 'u') {
    stack.value?.undo()
  } else if (e.key === '?') {
    helpOpen.value = !helpOpen.value
  } else if (e.key === 'o' || e.key === 'Enter') {
    // Ask the stack for its live top card — the page's deck snapshot
    // goes stale as soon as the first commit removes a card.
    stack.value?.openTop()
  } else if (e.key === 'R' && e.shiftKey) {
    syncAll()
  } else if (e.key === '/') {
    e.preventDefault()
    navigateTo('/search')
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<style scoped>
/* `tap-pad--y` in the template grows the pressable box vertically only — the
   two words sit 6px apart, so a sideways pad would make them fight for taps. */
.view-toggle {
  font-size: 10px;
  letter-spacing: 0.16em;
}
button.view-toggle:focus-visible {
  outline: 1px solid var(--tufte-accent);
}
</style>
