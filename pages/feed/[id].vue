<template>
  <DeckScreen
    v-if="!notFound"
    :key="feedId"
    :feed-id="feedId"
    :title="feedTitle"
    @not-found="notFound = true"
  />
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
        <MonoLabel dash class="topbar-title text-ink">The Reader</MonoLabel>
      </div>
    </header>
    <main class="flex flex-1 flex-col items-center justify-center gap-4 px-6 pb-16">
      <p class="text-body">No such feed.</p>
      <NuxtLink to="/sources"><ActionLabel accent>Back to sources</ActionLabel></NuxtLink>
    </main>
  </div>
</template>

<script setup lang="ts">
const route = useRoute()
const feedId = computed(() => Number(route.params.id))
const notFound = ref(false)

const { feeds, ensureFeeds, fetchFeeds } = useFeeds()
const feedTitle = computed(() => feeds.value.find((f) => f.id === feedId.value)?.title)
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

onMounted(() => {
  if (Number.isNaN(feedId.value)) { notFound.value = true; return }
  if (!feeds.value.length) (ensureFeeds ?? fetchFeeds)()
})

watch(() => route.params.id, () => { notFound.value = false })
</script>
