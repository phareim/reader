<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Choose a feed"
      @click.self="emit('close')"
    >
      <div class="juice-card w-full max-w-lg p-6 shadow-2xl">
        <header class="flex items-baseline justify-between gap-3">
          <MonoLabel dash class="text-ink">Feeds found</MonoLabel>
          <MonoLabel>{{ feeds.length }}</MonoLabel>
        </header>
        <HairlineRule class="mt-3 mb-3" />
        <p class="text-sm text-mute">{{ sourceHost }} offers more than one feed — pick the ones you want.</p>

        <ul class="mt-4 divide-y divide-rule">
          <li v-for="feed in feeds" :key="feed.url" class="feed-option py-3.5">
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="truncate font-reading text-base font-medium text-ink">{{ feed.title }}</div>
                <div class="feed-url truncate">{{ feed.url }}</div>
              </div>
              <MonoLabel v-if="isAdded(feed)" dash accent class="shrink-0">Added</MonoLabel>
              <ActionLabel
                v-else
                accent
                class="shrink-0"
                :disabled="busyUrl !== null"
                @click="emit('add', feed)"
              >{{ busyUrl === feed.url ? 'Adding…' : 'Add' }}</ActionLabel>
            </div>
          </li>
        </ul>

        <HairlineRule class="mt-6" />
        <div class="mt-4 flex justify-end">
          <ActionLabel @click="emit('close')">{{ addedUrls.length ? 'Done' : 'Cancel' }}</ActionLabel>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type { DiscoveredFeedOption } from '~/composables/useFeeds'

const props = defineProps<{
  feeds: DiscoveredFeedOption[]
  addedUrls: string[]
  busyUrl: string | null
}>()
const emit = defineEmits<{ add: [feed: DiscoveredFeedOption]; close: [] }>()

const sourceHost = computed(() => {
  try {
    return new URL(props.feeds[0]?.url || '').host.replace(/^www\./, '')
  } catch {
    return 'This site'
  }
})

function isAdded(feed: DiscoveredFeedOption) {
  return props.addedUrls.includes(feed.url)
}

function onWindowKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onWindowKey))
onUnmounted(() => window.removeEventListener('keydown', onWindowKey))
</script>

<style scoped>
.feed-url {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
  margin-top: 2px;
}
</style>
