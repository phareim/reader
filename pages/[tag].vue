<template>
  <DeckScreen v-if="!notFound" :key="tag" :tag="tag" @not-found="notFoundTag = tag" />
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
      <p class="text-body">No tag named "{{ tag }}".</p>
      <NuxtLink to="/"><ActionLabel accent>Back to the deck</ActionLabel></NuxtLink>
    </main>
  </div>
</template>

<script setup lang="ts">
const route = useRoute()
const tag = computed(() => String(route.params.tag))
const notFoundTag = useState<string | null>('tag-not-found', () => null)
const notFound = computed(() => notFoundTag.value === tag.value)
watch(() => route.params.tag, () => { notFoundTag.value = null })
onBeforeUnmount(() => { notFoundTag.value = null })

const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

if (import.meta.server) {
  try {
    await useRequestFetch()('/api/articles', { params: { tag: tag.value, limit: 1 } })
  } catch (err: any) {
    if (err?.statusCode === 404 && err?.data?.statusMessage === 'Tag not found') {
      notFoundTag.value = tag.value
      setResponseStatus(useRequestEvent()!, 404)
    }
  }
}
</script>
