<template>
  <div class="deck-viewport flex h-dvh flex-col overflow-hidden bg-paper">
    <header class="topbar">
      <div class="topbar-left">
        <button
          class="mobile-menu-btn"
          type="button"
          aria-label="Toggle navigation"
          @click="toggleSidebar"
        >
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="4" y1="7" x2="20" y2="7" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="17" x2="20" y2="17" />
          </svg>
        </button>

        <span class="flex min-w-0 items-center gap-2">
          <span v-if="!signedOut && headerCount > 0" class="lime-dot" aria-hidden="true" />
          <MonoLabel class="topbar-title min-w-0 truncate text-ink">{{ headerTitle }}</MonoLabel>
          <span
            v-if="!signedOut"
            class="topbar-meta"
            :aria-label="`${headerCount} unread`"
          >· {{ softCount(headerCount) }}</span>
        </span>
      </div>

      <div v-if="!signedOut" class="topbar-actions">
        <ClientOnly>
          <div
            v-if="showSurfaceToggle"
            class="seg-control two-col surface-seg"
            role="group"
            aria-label="Feed ranking mode"
          >
            <button
              type="button"
              class="seg-btn surface-toggle"
              :class="{ active: surfaceMode === 'morning' }"
              :aria-pressed="surfaceMode === 'morning'"
              title="Curated picks ranked by your personal taste"
              @click="switchSurface('morning')"
            >For you</button>
            <button
              type="button"
              class="seg-btn surface-toggle"
              :class="{ active: surfaceMode === 'all' }"
              :aria-pressed="surfaceMode === 'all'"
              title="All flowing unread articles"
              @click="switchSurface('all')"
            >All</button>
          </div>

          <div class="seg-control two-col view-seg" role="group" aria-label="View mode">
            <button
              type="button"
              class="seg-btn view-toggle"
              :class="{ active: viewMode === 'deck' }"
              :aria-pressed="viewMode === 'deck'"
              @click="setViewMode('deck')"
            >Deck</button>
            <button
              type="button"
              class="seg-btn view-toggle"
              :class="{ active: viewMode === 'grid' }"
              :aria-pressed="viewMode === 'grid'"
              @click="setViewMode('grid')"
            >Grid</button>
          </div>
        </ClientOnly>

        <button
          type="button"
          class="action-btn icon-only"
          :disabled="syncing"
          title="Sync feeds (Shift+R)"
          aria-label="Sync feeds"
          @click="syncAll"
        >
          <svg
            class="ico"
            :class="{ 'animate-spin': syncing }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </button>

        <button
          type="button"
          class="action-btn icon-only hidden sm:inline-flex"
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard shortcuts"
          @click="helpOpen = true"
        >
          <span style="font-size: 13px; font-weight: 500;">?</span>
        </button>
      </div>
    </header>

    <ClientOnly>
      <TopicBar v-if="!signedOut && props.feedId == null" :active-tag="props.tag" />
    </ClientOnly>

    <main class="deck-stage relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <ClientOnly>
        <!-- Signed out doorstep -->
        <div v-if="signedOut" class="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
          <div class="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-ink">
            <svg class="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#f3f3f3" d="M12 2a10 10 0 1 0 9.16 14L13.5 12l7.66-4A10 10 0 0 0 12 2Z" />
            </svg>
            <span>The Reader</span>
          </div>
          <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
            A calm reader for your feeds, saved articles, and highlights.
          </p>
          <ActionLabel accent @click="goLogin">Sign in</ActionLabel>
        </div>

        <template v-else-if="loaded">
          <div
            v-if="viewMode === 'deck'"
            class="mx-auto flex h-full w-full max-w-[540px] flex-col px-4 pt-4 pb-3 sm:px-6 sm:pt-6 sm:pb-5"
          >
            <div class="relative min-h-0 flex-1">
              <CardStack
                ref="stack"
                :articles="deckArticles"
                :can-elevate="personal"
                :no-feeds="!props.tag && !props.feedId && feedsLoaded && feeds.length === 0"
                :filtered-out-count="filteredOutCount"
                @count="unreadCount = $event"
                @show-all="switchSurface('all')"
              />
            </div>

            <!-- Quiet desktop triage bar so mouse users never have to guess swipes -->
            <div v-if="unreadCount > 0" class="mt-4 hidden items-center justify-center gap-2 md:flex">
              <button type="button" class="btn-subtle" title="Mark read (← / x)" @click="stack?.commit('left')">
                <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>Read</span>
              </button>
              <button type="button" class="btn-subtle" title="Skip to back (↓ / j)" @click="stack?.commit('down')">
                <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
                <span>Skip</span>
              </button>
              <button v-if="personal" type="button" class="btn-subtle" title="Elevate to SFL (↑)" @click="stack?.commit('up')">
                <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="17 11 12 6 7 11" />
                  <line x1="12" y1="6" x2="12" y2="18" />
                </svg>
                <span>Elevate</span>
              </button>
              <button type="button" class="btn-primary" title="Save to Shelf (→)" @click="stack?.commit('right')">
                <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M6 4h12v16l-6-4-6 4V4z" />
                </svg>
                <span>Save</span>
              </button>
            </div>
          </div>

          <ArticleGrid
            v-else
            ref="grid"
            :articles="gridArticles"
            :has-more="hasMore"
            :loading-more="loadingMore"
            :marking-all="markingAll"
            :filtered-out-count="filteredOutCount"
            @load-more="loadMoreArticles"
            @mark-all-read="markAllRead"
            @show-all="switchSurface('all')"
          />
        </template>

        <div v-else class="flex h-full items-center justify-center">
          <MonoLabel dash>Loading&hellip;</MonoLabel>
        </div>
      </ClientOnly>
    </main>

    <HelpOverlay :open="helpOpen" :mode="viewMode" @close="helpOpen = false" />
  </div>
</template>

<script setup lang="ts">
import type { Article } from '~/types'
import { softCount } from '~/utils/decay'
import { formatTopicLabel } from '~/utils/topics'

const props = defineProps<{ tag?: string; feedId?: number; title?: string }>()
const emit = defineEmits<{ notFound: [] }>()

const {
  fetchArticles,
  loadMoreArticles,
  unreadArticles,
  articles,
  total,
  hasMore,
  loadingMore,
  markAllAsRead,
  filteredOutCount: rawFilteredOutCount,
  hasTasteProfile: rawHasTasteProfile,
} = useArticles()
const { fetchSavedArticleIds, savedArticleIds } = useSavedArticles()
const { syncAll: syncFeeds, refreshFeed, feeds, ensureFeeds, fetchFeeds } = useFeeds()
const topicsApi = typeof useTopics === 'function' ? useTopics() : null
const surfaceApi = typeof useSurfaceMode === 'function' ? useSurfaceMode() : null
const { viewMode, setViewMode } = useViewMode()
const { personal, loggedIn, checked, fetchSession } = useAuth()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const surfaceMode = computed(() => surfaceApi?.surfaceMode.value ?? 'all')
const filteredOutCount = computed(() => rawFilteredOutCount?.value ?? 0)
const hasTasteProfile = computed(() => Boolean(rawHasTasteProfile?.value))
const showSurfaceToggle = computed(() => Boolean(surfaceApi && props.feedId == null && hasTasteProfile.value))

async function switchSurface(mode: 'morning' | 'all') {
  if (!surfaceApi || surfaceApi.surfaceMode.value === mode) return
  surfaceApi.setSurfaceMode(mode)
  await loadArticles()
  refillDeck()
}

const headerTitle = computed(() =>
  props.title ?? (props.tag ? formatTopicLabel(props.tag) : 'The Reader'),
)

const signedOut = computed(() => checked.value && !loggedIn.value)
const goLogin = () => navigateTo('/login')
const { showSuccess, showError } = useToast()

const stack = ref()
const grid = ref()
const syncing = ref(false)
const helpOpen = ref(false)

const deckArticles = ref<Article[]>([])
const unreadCount = ref(0)
const loaded = ref(false)
const feedsLoaded = ref(false)

const gridArticles = computed(() =>
  unreadArticles.value.filter((a) => !savedArticleIds.value.has(a.id)) as Article[],
)

const gridCount = computed(() => {
  const consumed = articles.value.length - gridArticles.value.length
  return Math.max(gridArticles.value.length, total.value - consumed)
})
const headerCount = computed(() =>
  viewMode.value === 'deck' ? unreadCount.value : gridCount.value,
)

function refillDeck() {
  deckArticles.value = [...unreadArticles.value] as Article[]
}

watch(viewMode, (mode) => {
  if (mode === 'deck' && loaded.value) refillDeck()
})

const loadArticles = () => fetchArticles(props.feedId, undefined, props.tag)

onMounted(async () => {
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
  ;(ensureFeeds ?? fetchFeeds)().catch(() => {}).finally(() => { feedsLoaded.value = true })
})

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
    topicsApi?.fetchTopics().catch(() => {})
    showSuccess(scoped ? 'Feed synced' : 'Feeds synced')
  } catch (err: any) {
    if (err?.statusCode === 404) { emit('notFound'); return }
    showError('Sync failed')
  } finally {
    syncing.value = false
  }
}

const markingAll = ref(false)
async function markAllRead() {
  if (markingAll.value) return
  markingAll.value = true
  try {
    const res = await markAllAsRead(props.feedId, props.tag)
    await loadArticles()
    refillDeck()
    topicsApi?.fetchTopics().catch(() => {})
    const n = res?.markedCount ?? 0
    showSuccess(n === 1 ? '1 article marked read' : `${n} articles marked read`)
  } catch {
    showError('Could not mark all read')
  } finally {
    markingAll.value = false
  }
}

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.target instanceof HTMLElement && e.target.isContentEditable) return
  if (helpOpen.value && e.key === 'Escape') {
    helpOpen.value = false
    return
  }
  if (viewMode.value === 'grid') {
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
.view-seg {
  min-width: 112px;
}

.surface-seg {
  min-width: 124px;
}

.view-seg .seg-btn,
.surface-seg .seg-btn {
  padding: 5px 10px;
}

@media (max-width: 960px) {
  .deck-stage {
    padding-bottom: calc(3.5rem + env(safe-area-inset-bottom));
  }
}
</style>
