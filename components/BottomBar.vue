<template>
  <nav
    v-if="visible"
    class="mobile-bottom-bar fixed bottom-0 inset-x-0 z-40 border-t border-rule"
    style="padding-bottom: env(safe-area-inset-bottom);"
  >
    <div class="mx-auto flex max-w-measure">
      <NuxtLink
        v-for="room in rooms"
        :key="room.path"
        :to="room.path"
        class="bottom-tab flex-1 py-3 text-center font-sans font-medium transition-colors focus-visible:outline focus-visible:outline-1"
        :class="isActive(room.path) ? 'text-accent-ink' : 'text-mute hover:text-ink'"
        :aria-current="isActive(room.path) ? 'page' : undefined"
      >{{ room.label }}</NuxtLink>
    </div>
  </nav>
</template>

<script setup lang="ts">
const route = useRoute()
const { feeds } = useFeeds()
const { loggedIn, checked } = useAuth()

const hasFoundFeed = computed(
  () => feeds.value.some((f: any) => f.kind === 'found') || route.name === 'found'
)

const rooms = computed(() => [
  { path: '/', label: 'Deck' },
  ...(hasFoundFeed.value ? [{ path: '/found', label: 'Found' }] : []),
  { path: '/shelf', label: 'Shelf' },
  { path: '/sources', label: 'Sources' },
])

const visible = computed(
  () => route.name !== 'article-id' && route.name !== 'login' && (loggedIn.value || !checked.value)
)

function isActive(path: string) {
  if (path === '/') return route.path === '/' || route.name === 'tag' || route.name === 'feed-id'
  if (path === '/found') return route.name === 'found'
  if (path === '/shelf') return route.name === 'shelf'
  if (path === '/sources') return route.name === 'sources'
  return route.path.startsWith(path)
}
</script>

<style scoped>
.mobile-bottom-bar {
  background: rgba(13, 13, 14, 0.92);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.bottom-tab {
  font-size: 12px;
  letter-spacing: -0.01em;
}
/* Desktop shows the persistent 232px WorkspaceSidebar instead. */
@media (min-width: 961px) {
  .mobile-bottom-bar {
    display: none;
  }
}
</style>
