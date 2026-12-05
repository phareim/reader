<template>
  <main class="fixed inset-0 overflow-y-auto overscroll-none">
    <div class="mx-auto max-w-measure px-3 pt-4 pb-24 sm:px-5 sm:pt-6">
      <div class="tufte-sheet room-sheet px-5 py-6">
        <header class="flex items-baseline justify-between">
          <ClientOnly>
            <div class="flex items-baseline gap-2">
              <button class="mono-button" :disabled="atMin" aria-label="Smaller text" @click="decrease">A−</button>
              <MonoLabel>{{ textSize }}%</MonoLabel>
              <button class="mono-button" :disabled="atMax" aria-label="Larger text" @click="increase">A+</button>
            </div>
          </ClientOnly>
          <MonoLabel class="inline-flex items-center gap-1.5">
            {{ feeds.length }}
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="feeds">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            </svg>
          </MonoLabel>
        </header>
        <HairlineRule class="mt-3 mb-5" />

        <div class="mb-6">
          <ActionLabel @click="navigateTo('/discover')">Discover</ActionLabel>
        </div>

        <!-- Add feed -->
        <form class="flex items-end gap-3" @submit.prevent="add">
          <div class="flex-1">
            <MonoLabel>Add a feed</MonoLabel>
            <input
              v-model="newUrl" type="text" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false"
              placeholder="vg.no or https://…/feed.xml"
              class="w-full border-0 border-b border-rule bg-transparent py-1.5 text-ink outline-none focus:border-accent"
            />
          </div>
          <ActionLabel accent :disabled="adding || !newUrl" @click="add">
            {{ adding ? 'Adding…' : 'Add' }}
          </ActionLabel>
        </form>

        <!-- Grouped feed list -->
        <section v-for="(group, tag) in feedsByTag" :key="tag" class="mt-8">
          <NuxtLink
            v-if="tag !== '__inbox__' && !RESERVED.has(String(tag))"
            :to="`/${encodeURIComponent(String(tag))}`"
            class="focus-visible:outline focus-visible:outline-1"
          ><MonoLabel dash>{{ tag }}</MonoLabel></NuxtLink>
          <MonoLabel v-else dash>{{ tag === '__inbox__' ? 'Inbox' : String(tag) }}</MonoLabel>
          <TransitionGroup tag="ul" name="feed-row" class="mt-1">
            <li v-for="feed in group" :key="feed.id" class="feed-row border-b border-rule py-3">
              <div class="flex items-baseline justify-between gap-3">
                <NuxtLink
                  :to="`/feed/${feed.id}`"
                  class="flex min-w-0 flex-1 items-center gap-2 text-lg text-ink hover:text-accent-ink focus-visible:outline focus-visible:outline-1"
                >
                  <FeedFavicon :src="feed.faviconUrl" :size="14" />
                  <span class="truncate">{{ feed.title }}</span>
                </NuxtLink>
                <div class="flex shrink-0 items-baseline gap-4">
                  <!-- Silence is the default: a caught-up feed shows no count. -->
                  <MonoLabel v-if="feed.unreadCount > 0">{{ feed.unreadCount }}</MonoLabel>
                  <button
                    class="mono-button feed-more"
                    :class="{ 'feed-more--open': expandedFeedId === feed.id }"
                    :aria-expanded="expandedFeedId === feed.id"
                    :aria-label="`Actions for ${feed.title}`"
                    @click="toggleActions(feed.id)"
                  >···</button>
                </div>
              </div>
              <p v-if="feedHealthNote(feed)" class="mt-0.5 text-sm italic text-mute">
                {{ feedHealthNote(feed) }}
              </p>
              <!-- The verbs live behind the ··· toggle — one row open at a time.
                   mono-button--tight + gap-y-4 because the row wraps on narrow
                   phones: full pads on two lines would overlap hit areas. -->
              <Transition name="verbs">
                <div v-if="expandedFeedId === feed.id" class="feed-verbs mt-2.5 flex flex-wrap gap-x-4 gap-y-4">
                  <button
                    v-if="(feed.kind ?? 'rss') === 'rss'"
                    class="mono-button mono-button--tight"
                    @click="syncFeed(feed)"
                  >{{ syncingFeedId === feed.id ? 'Syncing…' : 'Sync' }}</button>
                  <button class="mono-button mono-button--tight" @click="markRead(feed.id)">Mark read</button>
                  <button class="mono-button mono-button--tight" @click="editTags(feed)">Tags</button>
                  <!-- The pace cycles the feed's deck half-life through the
                       presets; unread articles older than ~3 half-lives rest
                       (fade from the deck without being marked read). -->
                  <button
                    v-if="(feed.kind ?? 'rss') === 'rss'"
                    class="mono-button mono-button--tight"
                    :title="feed.halfLifeHours === DECAY.FOREVER_HOURS
                      ? 'Articles from this feed never fade — tap to change the pace'
                      : `Articles fade from the deck after about ${halfLifeLabel(feed.halfLifeHours)} × 3 — tap to change the pace`"
                    @click="cyclePace(feed)"
                  >Pace {{ halfLifeLabel(feed.halfLifeHours) }}</button>
                  <button class="mono-button mono-button--tight mono-button--danger" @click="confirmDelete(feed)">Delete</button>
                </div>
              </Transition>
            </li>
          </TransitionGroup>
        </section>

        <!-- Linked sources (X / Reddit / Hacker News → Found). Rows for
             unconfigured OAuth clients are hidden by `available`. -->
        <section v-if="visibleLinks.length" class="mt-10">
          <MonoLabel dash>Linked sources</MonoLabel>
          <div
            v-for="link in visibleLinks" :key="link.source"
            class="mt-3 flex flex-wrap items-baseline justify-between gap-3 border-b border-rule pb-3"
          >
            <template v-if="link.linked">
              <div class="min-w-0">
                <span class="text-lg text-ink">{{ SOURCE_META[link.source].prefix }}{{ link.handle }}</span>
                <MonoLabel class="ml-2">{{ SOURCE_META[link.source].name }}</MonoLabel>
                <p class="mt-1 text-sm text-mute">
                  <template v-if="link.lastError">Sync failing — try relinking.</template>
                  <template v-else-if="link.lastSyncAt">{{ SOURCE_META[link.source].things }} synced {{ formatRelativeDate(link.lastSyncAt) }}.</template>
                  <template v-else>Linked — {{ SOURCE_META[link.source].things.toLowerCase() }} land in Found on the next sync.</template>
                </p>
              </div>
              <div class="flex items-center gap-4">
                <ActionLabel v-if="link.lastError && !isUsernameSource(link.source)" accent @click="linkSource(link.source)">Relink</ActionLabel>
                <button class="mono-button" @click="unlinkSource(link.source)">Unlink</button>
              </div>
            </template>
            <template v-else-if="isUsernameSource(link.source)">
              <div class="min-w-0 flex-1">
                <p class="text-sm text-mute">{{ SOURCE_META[link.source].pitch }}</p>
                <form class="mt-1 flex items-end gap-3" @submit.prevent="linkByUsername(link.source)">
                  <input
                    v-model="usernames[link.source]" type="text" autocapitalize="off" autocorrect="off" spellcheck="false"
                    :placeholder="SOURCE_META[link.source].placeholder"
                    class="w-44 border-0 border-b border-rule bg-transparent py-1 text-ink outline-none focus:border-accent"
                  />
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
        </section>

        <!-- Footer -->
        <HairlineRule class="mt-10" />
        <footer class="mt-4 flex flex-wrap items-center justify-between gap-3">
          <ActionLabel :disabled="syncing" @click="sync">{{ syncing ? 'Syncing…' : 'Sync all' }}</ActionLabel>
          <div class="flex items-center gap-4">
            <NuxtLink to="/mcp-settings"><MonoLabel>MCP</MonoLabel></NuxtLink>
            <template v-if="user">
              <MonoLabel>{{ user.email }}</MonoLabel>
              <button class="mono-button" @click="signOutAction">Sign out</button>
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
    </div>
  </main>
</template>

<script setup lang="ts">
import type { Feed } from '~/types'
import type { DiscoveredFeedOption, DetectedArticle } from '~/composables/useFeeds'
import { feedHealthNote } from '~/utils/feedHealth'
import { DECAY, halfLifeLabel, nextHalfLife } from '~/utils/decay'
import { RESERVED_ROUTES } from '~/utils/routes'

const RESERVED = RESERVED_ROUTES

const { feeds, feedsByTag, allTags, fetchFeeds, addFeed, smartAddFeed, deleteFeed, syncAll, refreshFeed, updateFeedTags, updateFeedHalfLife } = useFeeds()
const savedApi = typeof useSavedArticles === 'function' ? useSavedArticles() : null
const { markAllAsRead, fetchArticles } = useArticles()
const { user, signOut } = useAuth()
const { showSuccess, showError } = useToast()

// Global text-size preference (scales the root font-size — see useTextSize)
const { textSize, increase, decrease } = useTextSize()
const atMin = computed(() => textSize.value <= TEXT_SIZE.MIN)
const atMax = computed(() => textSize.value >= TEXT_SIZE.MAX)

const newUrl = ref('')
const adding = ref(false)
const syncing = ref(false)
const tagEditorFeed = ref<Feed | null>(null)

// The per-feed verb row is one tap away behind the ··· toggle; opening a
// row closes whichever other row was open.
const expandedFeedId = ref<number | null>(null)
function toggleActions(feedId: number) {
  expandedFeedId.value = expandedFeedId.value === feedId ? null : feedId
}

// Feed-picker state for when a site exposes several feeds
const discovered = ref<DiscoveredFeedOption[] | null>(null)
const addedUrls = ref<string[]>([])
const busyUrl = ref<string | null>(null)

// Save-as-article state for when the URL is an article page, not a feed
const detectedArticle = ref<DetectedArticle | null>(null)
const savingArticle = ref(false)

// Linked sources (X / Reddit / Hacker News / GitHub → Found)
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

// Public sources linked by a username form — no OAuth dance.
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
  // Returning from an OAuth dance: /sources?linked=<source>|error=<source>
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
    sourceLinks.value = [] // signed out — hide the section
  }
}

function linkSource(source: SourceLink['source']) {
  // Full navigation, not $fetch — the endpoint redirects to the provider's
  // authorize page.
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
      body: { username }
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
        imageUrl: article.imageUrl || undefined
      }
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

// Cycle the deck half-life through the presets. The button label updating is
// the feedback; a toast per tap would be noise.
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
/* The row verbs (Sync / Mark read / Tags / Delete, A−/A+, Unlink, Sign out)
   are `.mono-button` from assets/css/main.css — type, hover, focus ring and
   touch pad in one place, shared with the other rooms. */

/* The ··· toggle answers in ink while its verb row is open. The glyph is
   text, so it inherits the mono-button type + pad + focus ring. */
.feed-more { letter-spacing: 0.08em; }
.feed-more--open { color: var(--text-strong); }

/* Verb row reveal: a quiet fade-in (no leave — closing is instant). The
   global reduced-motion rule in main.css stills this. */
.verbs-enter-active { transition: opacity 0.18s ease, transform 0.18s ease; }
.verbs-enter-from { opacity: 0; transform: translateY(-2px); }

/* Feed row removal: fade + collapse so a deleted feed leaves the list cleanly */
.feed-row { transition: opacity .28s ease, transform .28s ease; }
.feed-row-leave-active { position: relative; }
.feed-row-leave-to { opacity: 0; transform: translateX(-12px); }
.feed-row-move { transition: transform .28s ease; }
@media (prefers-reduced-motion: reduce) {
  .feed-row, .feed-row-leave-active, .feed-row-move { transition: none; }
}
</style>
