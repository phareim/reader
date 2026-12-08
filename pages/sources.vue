<template>
  <header class="topbar">
    <div class="topbar-left">
      <button class="mobile-menu-btn" type="button" aria-label="Toggle navigation" @click="toggleSidebar">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </button>
      <MonoLabel dash class="topbar-title text-ink">Sources</MonoLabel>
      <span class="topbar-meta">· {{ feeds.length }}</span>
    </div>

    <div class="topbar-actions">
      <ClientOnly>
        <div class="flex items-center gap-1 rounded-[6px] border border-rule-card bg-paper-sunk px-1.5 py-0.5">
          <button class="mono-button px-1.5 py-1" :disabled="atMin" aria-label="Smaller text" @click="decrease">A−</button>
          <MonoLabel class="px-1">{{ textSize }}%</MonoLabel>
          <button class="mono-button px-1.5 py-1" :disabled="atMax" aria-label="Larger text" @click="increase">A+</button>
        </div>
      </ClientOnly>
      <ActionLabel class="hidden sm:inline-flex" @click="navigateTo('/discover')">Discover</ActionLabel>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <!-- Add feed -->
      <section class="juice-card p-5">
        <MonoLabel dash>Add a feed or article</MonoLabel>
        <form class="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center" @submit.prevent="add">
          <input
            v-model="newUrl"
            type="text"
            inputmode="url"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Blog, RSS feed, or YouTube channel / video URL"
            class="juice-input flex-1"
          >
          <ActionLabel accent :disabled="adding || !newUrl" @click="add">
            {{ adding ? 'Adding…' : 'Add' }}
          </ActionLabel>
        </form>
        <div class="mt-3 flex items-center justify-between sm:hidden">
          <ActionLabel @click="navigateTo('/discover')">Discover blogs</ActionLabel>
        </div>
      </section>

      <!-- Grouped feed list -->
      <section v-for="(group, tag) in feedsByTag" :key="tag" class="mt-8">
        <div class="mb-3 flex items-center justify-between px-1">
          <NuxtLink
            v-if="tag !== '__inbox__' && !RESERVED.has(String(tag))"
            :to="`/${encodeURIComponent(String(tag))}`"
            class="hover:text-ink focus-visible:outline focus-visible:outline-1"
          ><MonoLabel dash>{{ tag }}</MonoLabel></NuxtLink>
          <MonoLabel v-else dash>{{ tag === '__inbox__' ? 'Inbox' : String(tag) }}</MonoLabel>
        </div>

        <TransitionGroup tag="ul" name="feed-row" class="juice-card divide-y divide-rule">
          <li v-for="feed in group" :key="feed.id" class="feed-row px-5 py-3.5">
            <div class="flex items-center justify-between gap-3">
              <NuxtLink
                :to="`/feed/${feed.id}`"
                class="flex min-w-0 flex-1 items-center gap-2.5 text-[15px] font-medium text-ink transition-colors hover:text-accent-ink focus-visible:outline focus-visible:outline-1"
              >
                <FeedFavicon :src="feed.faviconUrl" :size="16" />
                <span class="truncate">{{ feed.title }}</span>
              </NuxtLink>
              <div class="flex shrink-0 items-center gap-4">
                <MonoLabel v-if="feed.unreadCount > 0">{{ feed.unreadCount }}</MonoLabel>
                <button
                  type="button"
                  class="mono-button feed-more"
                  :class="{ 'feed-more--open': expandedFeedId === feed.id }"
                  :aria-expanded="expandedFeedId === feed.id"
                  :aria-label="`Actions for ${feed.title}`"
                  @click="toggleActions(feed.id)"
                >···</button>
              </div>
            </div>
            <p v-if="feedHealthNote(feed)" class="mt-1 text-xs text-mute">
              {{ feedHealthNote(feed) }}
            </p>
            <Transition name="verbs">
              <div v-if="expandedFeedId === feed.id" class="feed-verbs mt-3 flex flex-wrap gap-2 border-t border-rule pt-3">
                <button
                  v-if="(feed.kind ?? 'rss') === 'rss'"
                  type="button"
                  class="btn-subtle px-3 py-1.5 text-xs"
                  @click="syncFeed(feed)"
                >{{ syncingFeedId === feed.id ? 'Syncing…' : 'Sync' }}</button>
                <button type="button" class="btn-subtle px-3 py-1.5 text-xs" @click="markRead(feed.id)">Mark read</button>
                <button type="button" class="btn-subtle px-3 py-1.5 text-xs" @click="editTags(feed)">Tags</button>
                <button
                  v-if="(feed.kind ?? 'rss') === 'rss'"
                  type="button"
                  class="btn-subtle px-3 py-1.5 text-xs"
                  :title="feed.halfLifeHours === DECAY.FOREVER_HOURS
                    ? 'Articles from this feed never fade — tap to change the pace'
                    : `Articles fade from the deck after about ${halfLifeLabel(feed.halfLifeHours)} × 3 — tap to change the pace`"
                  @click="cyclePace(feed)"
                >Pace {{ halfLifeLabel(feed.halfLifeHours) }}</button>
                <button type="button" class="mono-button mono-button--tight mono-button--danger ml-auto px-2 py-1.5" @click="confirmDelete(feed)">Delete</button>
              </div>
            </Transition>
          </li>
        </TransitionGroup>
      </section>

      <!-- Linked sources -->
      <section v-if="visibleLinks.length" class="mt-10">
        <div class="mb-3 px-1">
          <MonoLabel dash>Linked sources</MonoLabel>
        </div>
        <div class="juice-card divide-y divide-rule">
          <div
            v-for="link in visibleLinks"
            :key="link.source"
            class="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
          >
            <template v-if="link.linked">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-[15px] font-medium text-ink">{{ SOURCE_META[link.source].prefix }}{{ link.handle }}</span>
                  <MonoLabel accent>{{ SOURCE_META[link.source].name }}</MonoLabel>
                </div>
                <p class="mt-1 text-xs text-mute">
                  <template v-if="link.lastError">Sync failing — try relinking.</template>
                  <template v-else-if="link.lastSyncAt">{{ SOURCE_META[link.source].things }} synced {{ formatRelativeDate(link.lastSyncAt) }}.</template>
                  <template v-else>Linked — {{ SOURCE_META[link.source].things.toLowerCase() }} land in Found on the next sync.</template>
                </p>
              </div>
              <div class="flex items-center gap-3">
                <ActionLabel v-if="link.lastError && !isUsernameSource(link.source)" accent @click="linkSource(link.source)">Relink</ActionLabel>
                <button type="button" class="mono-button mono-button--danger" @click="unlinkSource(link.source)">Unlink</button>
              </div>
            </template>

            <template v-else-if="isUsernameSource(link.source)">
              <div class="min-w-0 flex-1">
                <p class="text-sm text-mute">{{ SOURCE_META[link.source].pitch }}</p>
                <form class="mt-2.5 flex items-center gap-2.5" @submit.prevent="linkByUsername(link.source)">
                  <input
                    v-model="usernames[link.source]"
                    type="text"
                    autocapitalize="off"
                    autocorrect="off"
                    spellcheck="false"
                    :placeholder="SOURCE_META[link.source].placeholder"
                    class="juice-input max-w-[220px] py-2"
                  >
                  <ActionLabel :disabled="linkingUsername === link.source || !usernames[link.source]?.trim()" @click="linkByUsername(link.source)">
                    {{ linkingUsername === link.source ? 'Linking…' : 'Link' }}
                  </ActionLabel>
                </form>
              </div>
            </template>

            <template v-else>
              <p class="text-sm text-mute">{{ SOURCE_META[link.source].pitch }}</p>
              <ActionLabel @click="linkSource(link.source)">Link {{ SOURCE_META[link.source].name }}</ActionLabel>
            </template>
          </div>
        </div>
      </section>

      <!-- Footer -->
      <footer class="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-5">
        <ActionLabel :disabled="syncing" @click="sync">{{ syncing ? 'Syncing…' : 'Sync all' }}</ActionLabel>
        <div class="flex flex-wrap items-center gap-4 text-xs text-mute">
          <NuxtLink to="/mcp-settings" class="hover:text-ink transition-colors"><MonoLabel>MCP</MonoLabel></NuxtLink>
          <template v-if="user">
            <MonoLabel>{{ user.email }}</MonoLabel>
            <button type="button" class="mono-button" @click="signOutAction">Sign out</button>
          </template>
          <NuxtLink v-else to="/login"><MonoLabel accent>Sign in</MonoLabel></NuxtLink>
        </div>
      </footer>

      <TagEditorOverlay
        v-if="tagEditorFeed"
        :feed="tagEditorFeed"
        :all-tags="allTags"
        @close="tagEditorFeed = null"
        @save="saveTags"
      />

      <FeedPickerOverlay
        v-if="discovered"
        :feeds="discovered"
        :added-urls="addedUrls"
        :busy-url="busyUrl"
        @add="addDiscovered"
        @close="closePicker"
      />

      <SaveArticleOverlay
        v-if="detectedArticle"
        :article="detectedArticle"
        :saving="savingArticle"
        @save="saveDetectedArticle"
        @close="detectedArticle = null"
      />
    </div>
  </main>
</template>

<script setup lang="ts">
import type { Feed } from '~/types'
import type { DiscoveredFeedOption, DetectedArticle } from '~/composables/useFeeds'
import { feedHealthNote } from '~/utils/feedHealth'
import { DECAY, halfLifeLabel, nextHalfLife } from '~/utils/decay'
import { RESERVED_ROUTES } from '~/utils/routes'
import { formatRelativeDate } from '~/utils/formatDate'

const RESERVED = RESERVED_ROUTES

const { feeds, feedsByTag, allTags, fetchFeeds, addFeed, smartAddFeed, deleteFeed, syncAll, refreshFeed, updateFeedTags, updateFeedHalfLife } = useFeeds()
const savedApi = typeof useSavedArticles === 'function' ? useSavedArticles() : null
const { markAllAsRead, fetchArticles } = useArticles()
const { user, signOut } = useAuth()
const { showSuccess, showError } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const { textSize, increase, decrease } = useTextSize()
const atMin = computed(() => textSize.value <= TEXT_SIZE.MIN)
const atMax = computed(() => textSize.value >= TEXT_SIZE.MAX)

const newUrl = ref('')
const adding = ref(false)
const syncing = ref(false)
const tagEditorFeed = ref<Feed | null>(null)

const expandedFeedId = ref<number | null>(null)
function toggleActions(feedId: number) {
  expandedFeedId.value = expandedFeedId.value === feedId ? null : feedId
}

const discovered = ref<DiscoveredFeedOption[] | null>(null)
const addedUrls = ref<string[]>([])
const busyUrl = ref<string | null>(null)

const detectedArticle = ref<DetectedArticle | null>(null)
const savingArticle = ref(false)

type SourceLink = {
  source: 'x' | 'reddit' | 'hackernews' | 'github'
  available: boolean
  linked: boolean
  handle?: string | null
  lastSyncAt?: string | null
  lastError?: string | null
}
const SOURCE_META = {
  x: { name: 'X', prefix: '@', things: 'Bookmarks', pitch: 'Bring your X bookmarks into the Found feed.' },
  reddit: { name: 'Reddit', prefix: 'u/', things: 'Saved items', pitch: 'Bring your saved Reddit posts and comments into Found.' },
  hackernews: { name: 'Hacker News', prefix: '', things: 'Favorites', pitch: 'Bring your public Hacker News favorites into Found.', placeholder: 'HN username' },
  github: { name: 'GitHub', prefix: '', things: 'Stars', pitch: 'Bring your public GitHub stars into Found.', placeholder: 'GitHub username' },
} as const

type UsernameSource = 'hackernews' | 'github'
const isUsernameSource = (s: SourceLink['source']): s is UsernameSource =>
  s === 'hackernews' || s === 'github'

const sourceLinks = ref<SourceLink[]>([])
const visibleLinks = computed(() => sourceLinks.value.filter((l) => l.available))
const usernames = reactive<Record<UsernameSource, string>>({ hackernews: '', github: '' })
const linkingUsername = ref<UsernameSource | null>(null)

onMounted(() => {
  fetchFeeds()
  fetchSourceLinks()
  const q = useRoute().query
  const linkedSource = q.linked as keyof typeof SOURCE_META | undefined
  const errorSource = q.error as keyof typeof SOURCE_META | undefined
  if (linkedSource && SOURCE_META[linkedSource]) showSuccess(`${SOURCE_META[linkedSource].name} account linked`)
  else if (errorSource && SOURCE_META[errorSource]) showError(`Could not link the ${SOURCE_META[errorSource].name} account`)
  if (linkedSource || errorSource) navigateTo('/sources', { replace: true })
})

async function fetchSourceLinks() {
  try {
    const res = await $fetch<{ sources: SourceLink[] }>('/api/sources/links')
    sourceLinks.value = res.sources
  } catch {
    sourceLinks.value = []
  }
}

function linkSource(source: SourceLink['source']) {
  window.location.href = `/api/auth/${source}/start`
}

async function linkByUsername(source: UsernameSource) {
  const username = usernames[source].trim()
  const name = SOURCE_META[source].name
  if (!username || linkingUsername.value) return
  linkingUsername.value = source
  try {
    const res = await $fetch<{ handle: string }>(`/api/sources/links/${source}`, {
      method: 'POST',
      body: { username },
    })
    usernames[source] = ''
    await fetchSourceLinks()
    showSuccess(`Linked ${name} as ${res.handle}`)
  } catch (err: any) {
    showError(err.statusCode === 404 || err.status === 404 ? `No such ${name} user` : `Could not link ${name}`)
  } finally {
    linkingUsername.value = null
  }
}

async function unlinkSource(source: SourceLink['source']) {
  const meta = SOURCE_META[source]
  if (!window.confirm(`Unlink ${meta.name}? Already-collected items stay in Found.`)) return
  try {
    await $fetch(`/api/sources/links/${source}`, { method: 'DELETE' })
    await fetchSourceLinks()
    showSuccess(`${meta.name} unlinked`)
  } catch { showError('Failed to unlink') }
}

async function add() {
  if (!newUrl.value || adding.value) return
  adding.value = true
  try {
    const res = await smartAddFeed(newUrl.value)
    if (res.type === 'feed_added') {
      showSuccess(`Added ${res.feed.title} — ${res.articlesAdded} articles`)
      newUrl.value = ''
    } else if (res.type === 'feed_exists') {
      showError(`Already subscribed to ${res.feed.title}`)
    } else if (res.type === 'feeds_discovered') {
      addedUrls.value = []
      discovered.value = res.feeds
    } else if (res.type === 'article_detected') {
      detectedArticle.value = res.article
    } else if (res.type === 'unknown') {
      detectedArticle.value = { title: res.suggestion.title, url: res.suggestion.url }
    } else {
      showError('No feed found at that URL')
    }
  } catch (err: any) {
    showError(err.data?.message || 'Could not find a feed at that URL')
  } finally {
    adding.value = false
  }
}

async function addDiscovered(feed: DiscoveredFeedOption) {
  if (busyUrl.value) return
  busyUrl.value = feed.url
  try {
    const res = await addFeed(feed.url)
    addedUrls.value = [...addedUrls.value, feed.url]
    showSuccess(`Added — ${res.articlesAdded} articles`)
  } catch (err: any) {
    if (err.statusCode === 409 || err.status === 409) {
      addedUrls.value = [...addedUrls.value, feed.url]
      showError('Already subscribed to that feed')
    } else {
      showError(err.data?.message || 'Could not add that feed')
    }
  } finally {
    busyUrl.value = null
  }
}

function closePicker() {
  if (addedUrls.value.length) newUrl.value = ''
  discovered.value = null
}

async function saveDetectedArticle() {
  const article = detectedArticle.value
  if (!article || savingArticle.value) return
  savingArticle.value = true
  try {
    await $fetch('/api/articles/manual', {
      method: 'POST',
      body: {
        title: article.title,
        url: article.url,
        content: article.content || undefined,
        summary: article.description || undefined,
        author: article.author || undefined,
        imageUrl: article.imageUrl || undefined,
      },
    })
    detectedArticle.value = null
    newUrl.value = ''
    savedApi?.fetchSavedArticleIds?.().catch(() => {})
    showSuccess('Saved to your shelf')
  } catch (err: any) {
    showError(err.data?.message || 'Could not save that article')
  } finally {
    savingArticle.value = false
  }
}

const syncingFeedId = ref<number | null>(null)

async function syncFeed(feed: Feed) {
  if (syncingFeedId.value !== null) return
  syncingFeedId.value = feed.id
  try {
    const res = await refreshFeed(feed.id)
    const n = res?.newArticles ?? 0
    showSuccess(n === 0 ? 'No new articles' : n === 1 ? '1 new article' : `${n} new articles`)
  } catch { showError('Sync failed') }
  finally { syncingFeedId.value = null }
}

async function markRead(feedId: number) {
  try {
    await markAllAsRead(feedId)
    await fetchFeeds()
    showSuccess('Marked read')
  } catch { showError('Failed to mark read') }
}

function editTags(feed: Feed) {
  tagEditorFeed.value = feed
}

async function cyclePace(feed: Feed) {
  try {
    await updateFeedHalfLife(feed.id, nextHalfLife(feed.halfLifeHours))
  } catch {
    showError('Could not update pace')
  }
}

async function saveTags(tags: string[]) {
  const feed = tagEditorFeed.value
  tagEditorFeed.value = null
  if (!feed) return
  try {
    await updateFeedTags(feed.id, tags)
    showSuccess('Tags updated')
  } catch { showError('Failed to update tags') }
}

async function confirmDelete(feed: Feed) {
  if (!window.confirm(`Delete "${feed.title}" and all its articles?`)) return
  try {
    const res = await deleteFeed(feed.id)
    if (expandedFeedId.value === feed.id) expandedFeedId.value = null
    const n = res?.deletedArticles ?? 0
    showSuccess(n === 1 ? 'Deleted — 1 article' : `Deleted — ${n} articles`)
  } catch { showError('Failed to delete feed') }
}

async function sync() {
  syncing.value = true
  try {
    await syncAll()
    await fetchArticles()
    showSuccess('All feeds synced')
  } catch { showError('Sync failed') }
  finally { syncing.value = false }
}

async function signOutAction() {
  await signOut()
  navigateTo('/login')
}
</script>

<style scoped>
.feed-more { letter-spacing: 0.08em; }
.feed-more--open { color: var(--accent-dot); }

.verbs-enter-active { transition: opacity 0.16s ease, transform 0.16s ease; }
.verbs-enter-from { opacity: 0; transform: translateY(-2px); }

.feed-row { transition: opacity .24s ease, transform .24s ease; }
.feed-row-leave-active { position: relative; }
.feed-row-leave-to { opacity: 0; transform: translateX(-12px); }
.feed-row-move { transition: transform .24s ease; }
@media (prefers-reduced-motion: reduce) {
  .feed-row, .feed-row-leave-active, .feed-row-move { transition: none; }
}
</style>
