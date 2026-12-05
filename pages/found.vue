<template>
  <DeckScreen v-if="foundFeed" :key="foundFeed.id" :feed-id="foundFeed.id" title="Found" />
  <div v-else class="flex min-h-dvh flex-col bg-paper">
    <header class="topbar">
      <div class="topbar-left">
        <button class="mobile-menu-btn" type="button" aria-label="Toggle navigation" @click="toggleSidebar">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="4" y1="7" x2="20" y2="7" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="17" x2="20" y2="17" />
          </svg>
        </button>
        <MonoLabel dash class="topbar-title text-ink">Found</MonoLabel>
      </div>
    </header>
    <main class="flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-16 text-center">
      <template v-if="loading">
        <MonoLabel dash>Loading…</MonoLabel>
      </template>
      <template v-else>
        <p class="max-w-md font-reading text-base font-light leading-relaxed text-mute">
          Nothing found yet. Bookmarks you save on X, Reddit, Hacker News, or GitHub land here automatically.
        </p>
        <NuxtLink to="/"><ActionLabel>Back to the deck</ActionLabel></NuxtLink>
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
const { feeds, ensureFeeds, fetchFeeds, loading } = useFeeds()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const foundFeed = computed(() => feeds.value.find((f) => f.kind === 'found'))

onMounted(() => {
  if (!feeds.value.length) (ensureFeeds ?? fetchFeeds)()
})
</script>
