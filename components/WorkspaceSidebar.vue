<template>
  <div v-if="sidebarOpen" class="sidebar-backdrop" aria-hidden="true" @click="closeSidebar" />
  <aside class="sidebar" :class="{ open: sidebarOpen }" aria-label="Workspace navigation">
    <NuxtLink to="/" class="brand" @click="closeSidebar">
      <svg class="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#f3f3f3" d="M12 2a10 10 0 1 0 9.16 14L13.5 12l7.66-4A10 10 0 0 0 12 2Z" />
      </svg>
      <span>The Reader</span>
    </NuxtLink>

    <button class="search-trigger" type="button" aria-label="Quick search" @click="triggerSearch">
      <span class="search-left">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="20" y1="20" x2="16.2" y2="16.2" />
        </svg>
        <span>Search</span>
      </span>
      <span class="kbd">⌘K</span>
    </button>

    <nav class="nav-group" aria-label="Primary rooms">
      <NuxtLink to="/" class="nav-item" :class="{ active: isActive('/') }" :aria-current="isActive('/') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="4" y="5" width="16" height="14" rx="2" />
            <line x1="8" y1="10" x2="16" y2="10" />
            <line x1="8" y1="14" x2="13" y2="14" />
          </svg>
          <span>Deck</span>
        </span>
        <span v-if="deckUnread > 0" class="nav-count"><span class="lime-dot" />{{ softCount(deckUnread) }}</span>
      </NuxtLink>

      <NuxtLink v-if="hasFoundFeed" to="/found" class="nav-item" :class="{ active: isActive('/found') }" :aria-current="isActive('/found') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 4h12v16l-6-4-6 4V4z" />
          </svg>
          <span>Found</span>
        </span>
        <span v-if="foundUnread > 0" class="nav-count">{{ softCount(foundUnread) }}</span>
      </NuxtLink>

      <NuxtLink to="/shelf" class="nav-item" :class="{ active: isActive('/shelf') }" :aria-current="isActive('/shelf') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 6h16" />
            <path d="M4 12h16" />
            <path d="M4 18h10" />
          </svg>
          <span>Shelf</span>
        </span>
        <span v-if="savedCount > 0" class="nav-count">{{ savedCount }}</span>
      </NuxtLink>

      <NuxtLink to="/sources" class="nav-item" :class="{ active: isActive('/sources') }" :aria-current="isActive('/sources') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="6" cy="18" r="2" />
            <path d="M4 11a9 9 0 0 1 9 9" />
            <path d="M4 4a16 16 0 0 1 16 16" />
          </svg>
          <span>Sources</span>
        </span>
        <span v-if="feeds.length > 0" class="nav-count">{{ feeds.length }}</span>
      </NuxtLink>
    </nav>

    <div class="nav-divider" />

    <template v-if="sidebarTopics.length > 0">
      <div class="sidebar-section-head">
        <span>Topics</span>
        <button
          v-if="overflowTopics.length > 0"
          type="button"
          class="sidebar-section-toggle"
          @click="showAllTopics = !showAllTopics"
        >{{ showAllTopics ? 'Less' : `All (${allActiveTopics.length})` }}</button>
      </div>

      <nav class="nav-group" aria-label="Topics">
        <NuxtLink
          v-for="topic in visibleSidebarTopics"
          :key="topic.slug"
          :to="`/${encodeURIComponent(topic.slug)}`"
          class="nav-item"
          :class="{ active: isTopicActive(topic.slug) }"
          :aria-current="isTopicActive(topic.slug) ? 'page' : undefined"
          @click="closeSidebar"
        >
          <span class="nav-item-left">
            <span
              class="topic-nav-dot"
              :class="{ active: isTopicActive(topic.slug), fresh: topic.freshCount > 0 }"
              aria-hidden="true"
            />
            <span class="truncate">{{ topic.label }}</span>
          </span>
          <span v-if="topic.flowingCount > 0" class="nav-count">{{ softCount(topic.flowingCount) }}</span>
        </NuxtLink>
      </nav>

      <div class="nav-divider" />
    </template>

    <nav class="nav-group" aria-label="Library rooms">
      <NuxtLink to="/highlights" class="nav-item" :class="{ active: isActive('/highlights') }" :aria-current="isActive('/highlights') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
          <span>Highlights</span>
        </span>
      </NuxtLink>

      <NuxtLink to="/good-reads" class="nav-item" :class="{ active: isActive('/good-reads') }" :aria-current="isActive('/good-reads') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8l-5.8 3 1.1-6.4L2.6 9.8l6.5-.9z" />
          </svg>
          <span>Good reads</span>
        </span>
      </NuxtLink>

      <NuxtLink to="/taste" class="nav-item" :class="{ active: isActive('/taste') }" :aria-current="isActive('/taste') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="4" y1="6" x2="20" y2="6" />
            <circle cx="9" cy="6" r="2" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="15" cy="12" r="2" />
            <line x1="4" y1="18" x2="20" y2="18" />
            <circle cx="11" cy="18" r="2" />
          </svg>
          <span>Taste</span>
        </span>
      </NuxtLink>

      <NuxtLink to="/discover" class="nav-item" :class="{ active: isActive('/discover') }" :aria-current="isActive('/discover') ? 'page' : undefined" @click="closeSidebar">
        <span class="nav-item-left">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
          </svg>
          <span>Discover</span>
        </span>
      </NuxtLink>
    </nav>

    <div class="sidebar-footer">
      <span class="sync-status">
        <span class="lime-dot" />
        <span class="truncate">Self-hosted</span>
      </span>
      <NuxtLink to="/mcp-settings" class="hover:text-ink transition-colors" @click="closeSidebar">MCP</NuxtLink>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { softCount } from '~/utils/decay'

const route = useRoute()
const { open: sidebarOpen, closeSidebar } = useSidebar()
const { openPalette } = useCommandPalette()
const { feeds, ensureFeeds } = useFeeds()
const topicsApi = typeof useTopics === 'function' ? useTopics() : null
const { savedArticleIds, ensureSavedArticleIds } = useSavedArticles()
const { loggedIn } = useAuth()
const showAllTopics = ref(false)

const foundFeed = computed(() => feeds.value.find((f: any) => f.kind === 'found'))
const hasFoundFeed = computed(() => Boolean(foundFeed.value) || route.name === 'found')
const foundUnread = computed(() => foundFeed.value?.unreadCount ?? 0)
const deckUnread = computed(() =>
  feeds.value.reduce((sum: number, f: any) => sum + (f.kind === 'found' ? 0 : (f.unreadCount || 0)), 0),
)
const savedCount = computed(() => savedArticleIds.value.size)

const activeTagSlug = computed(() =>
  route.name === 'tag' && route.params.tag ? String(route.params.tag) : null,
)
const topicSelection = computed(() =>
  topicsApi ? topicsApi.getSelection(activeTagSlug.value) : { featured: [], overflow: [] },
)
const sidebarTopics = computed(() => topicSelection.value.featured)
const overflowTopics = computed(() => topicSelection.value.overflow)
const allActiveTopics = computed(() => [
  ...topicSelection.value.featured,
  ...topicSelection.value.overflow,
])
const visibleSidebarTopics = computed(() =>
  showAllTopics.value ? allActiveTopics.value : sidebarTopics.value,
)

function isTopicActive(slug: string) {
  return Boolean(activeTagSlug.value && activeTagSlug.value.toLowerCase() === slug.toLowerCase())
}

function isActive(path: string) {
  if (path === '/') return route.path === '/' || route.name === 'feed-id' || route.name === 'article-id'
  return route.path === path || route.path.startsWith(`${path}/`)
}

function triggerSearch() {
  closeSidebar()
  openPalette()
}

watch(() => route.fullPath, () => {
  closeSidebar()
})

watch(loggedIn, (isIn) => {
  if (import.meta.client && isIn) {
    ensureFeeds().catch(() => {})
    topicsApi?.ensureTopics().catch(() => {})
    ensureSavedArticleIds().catch(() => {})
  }
}, { immediate: true })

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && sidebarOpen.value) {
    closeSidebar()
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>
