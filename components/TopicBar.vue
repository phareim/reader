<template>
  <nav v-if="featured.length > 0" class="topic-bar" aria-label="Topics">
    <div class="topic-strip">
      <NuxtLink
        to="/"
        class="juice-chip topic-chip"
        :class="{ active: !activeTagLower }"
        :aria-current="!activeTagLower ? 'page' : undefined"
      >
        <span>All</span>
      </NuxtLink>

      <NuxtLink
        v-for="topic in featured"
        :key="topic.slug"
        :to="`/${encodeURIComponent(topic.slug)}`"
        class="juice-chip topic-chip"
        :class="{ active: isActive(topic.slug) }"
        :aria-current="isActive(topic.slug) ? 'page' : undefined"
      >
        <span
          v-if="topic.freshCount > 0 && !isActive(topic.slug)"
          class="topic-fresh-dot"
          aria-hidden="true"
        />
        <span>{{ topic.label }}</span>
        <span v-if="topic.flowingCount > 0" class="topic-count">{{ softCount(topic.flowingCount) }}</span>
      </NuxtLink>
    </div>

    <div v-if="allActiveTopics.length > 1" ref="moreWrapEl" class="topic-more-wrap">
      <button
        type="button"
        class="topic-more-btn"
        :class="{ active: moreOpen }"
        :aria-expanded="moreOpen"
        aria-haspopup="dialog"
        aria-label="All topics and pins"
        @click="moreOpen = !moreOpen"
      >
        <span>{{ overflow.length > 0 ? `+${overflow.length}` : 'Topics' }}</span>
        <svg
          class="topic-chevron"
          :class="{ rotated: moreOpen }"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      <div v-if="moreOpen" class="topic-popover" role="dialog" aria-label="All topics">
        <div class="topic-popover-head">
          <span class="popover-label">Topics</span>
          <span class="topic-popover-hint">Pin to keep in bar</span>
        </div>

        <ul class="topic-popover-list">
          <li v-for="topic in allActiveTopics" :key="topic.slug" class="topic-popover-row">
            <NuxtLink
              :to="`/${encodeURIComponent(topic.slug)}`"
              class="topic-popover-link"
              :class="{ active: isActive(topic.slug) }"
              @click="moreOpen = false"
            >
              <span class="topic-popover-name">
                <span
                  v-if="topic.freshCount > 0"
                  class="topic-fresh-dot"
                  aria-hidden="true"
                />
                <span class="truncate">{{ topic.label }}</span>
              </span>
              <span class="topic-popover-count">{{ softCount(topic.flowingCount) }}</span>
            </NuxtLink>

            <button
              type="button"
              class="topic-pin-btn"
              :class="{ pinned: isPinned(topic.slug) }"
              :aria-pressed="isPinned(topic.slug)"
              :title="isPinned(topic.slug) ? `Unpin ${topic.label}` : `Pin ${topic.label}`"
              :aria-label="isPinned(topic.slug) ? `Unpin ${topic.label}` : `Pin ${topic.label}`"
              @click.stop="togglePin(topic.slug)"
            >
              <svg
                class="topic-pin-ico"
                viewBox="0 0 24 24"
                :fill="isPinned(topic.slug) ? 'currentColor' : 'none'"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 17v5" />
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
              </svg>
            </button>
          </li>
        </ul>
      </div>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { softCount } from '~/utils/decay'

const props = defineProps<{ activeTag?: string }>()

const topicsApi = typeof useTopics === 'function' ? useTopics() : null
const moreOpen = ref(false)
const moreWrapEl = ref<HTMLElement | null>(null)

const activeTagLower = computed(() => props.activeTag?.trim().toLowerCase() || '')

const selection = computed(() => {
  if (!topicsApi) return { featured: [], overflow: [] }
  return topicsApi.getSelection(props.activeTag)
})

const featured = computed(() => selection.value.featured)
const overflow = computed(() => selection.value.overflow)
const allActiveTopics = computed(() => {
  if (!topicsApi) return []
  return topicsApi.topics.value.filter(
    (t) => t.flowingCount > 0 || topicsApi.isPinned(t.slug) || t.slug.toLowerCase() === activeTagLower.value,
  )
})

function isActive(slug: string) {
  return activeTagLower.value === slug.toLowerCase()
}

function isPinned(slug: string) {
  return topicsApi ? topicsApi.isPinned(slug) : false
}

function togglePin(slug: string) {
  topicsApi?.togglePin(slug)
}

function onDocClick(e: MouseEvent) {
  if (!moreOpen.value) return
  const target = e.target as Node | null
  if (moreWrapEl.value && target && !moreWrapEl.value.contains(target)) {
    moreOpen.value = false
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && moreOpen.value) {
    moreOpen.value = false
  }
}

onMounted(() => {
  topicsApi?.ensureTopics().catch(() => {})
  document.addEventListener('click', onDocClick)
  window.addEventListener('keydown', onKey)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('keydown', onKey)
})
</script>
