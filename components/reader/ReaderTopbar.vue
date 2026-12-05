<template>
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

      <button type="button" class="back-link" aria-label="Back to Deck" @click="emit('back')">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span class="truncate">
          <strong>Deck</strong><span v-if="unreadCount > 0" class="hidden sm:inline"> · {{ softCount(unreadCount) }} unread</span>
        </span>
      </button>
    </div>

    <div class="topbar-actions">
      <button
        class="action-btn"
        :class="{ active: readAloud !== 'idle' }"
        type="button"
        title="Listen (read aloud)"
        :aria-label="readAloud === 'idle' ? 'Listen (read aloud)' : 'Stop reading aloud'"
        @click="emit('listen')"
      >
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
          <rect x="3" y="13" width="4" height="6" rx="1.5" />
          <rect x="17" y="13" width="4" height="6" rx="1.5" />
        </svg>
        <span class="action-label-text">{{ readAloud === 'loading' ? 'Voice…' : readAloud === 'idle' ? 'Listen' : 'Listening' }}</span>
      </button>

      <button
        class="action-btn"
        type="button"
        title="Speed read (RSVP)"
        aria-label="Speed read (RSVP)"
        @click="emit('rsvp')"
      >
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polygon points="13 3 4 14 11 14 10 21 20 10 13 10 13 3" />
        </svg>
        <span class="action-label-text">Speed read</span>
      </button>

      <span class="action-sep" aria-hidden="true" />

      <button
        class="action-btn icon-only"
        :class="{ active: saved }"
        type="button"
        :title="saved ? 'Remove from Shelf' : 'Save to Shelf'"
        :aria-label="saved ? 'Saved to Shelf' : 'Save to Shelf'"
        @click="emit('toggleSave')"
      >
        <svg class="ico" viewBox="0 0 24 24" :fill="saved ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 4h12v16l-6-4-6 4V4z" />
        </svg>
      </button>

      <button
        v-if="personal"
        class="action-btn icon-only"
        :disabled="elevating"
        type="button"
        title="Elevate to SFL"
        aria-label="Elevate article"
        @click="emit('elevate')"
      >
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="17 11 12 6 7 11" />
          <line x1="12" y1="6" x2="12" y2="18" />
        </svg>
      </button>

      <button
        class="action-btn icon-only"
        :class="{ active: comfortOpen }"
        type="button"
        title="Text size and comfort"
        aria-label="Reading comfort settings"
        :aria-expanded="comfortOpen"
        @click.stop="comfortOpen = !comfortOpen"
      >
        <span style="font-size: 13px; font-weight: 500; letter-spacing: -0.3px;">Aa</span>
      </button>

      <a
        v-if="originalUrl"
        class="action-btn icon-only"
        :href="originalUrl"
        target="_blank"
        rel="noopener noreferrer"
        title="Open original"
        aria-label="Open original article"
      >
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 4h6v6" />
          <line x1="10" y1="14" x2="20" y2="4" />
          <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
        </svg>
      </a>

      <ReaderComfortPopover v-if="comfortOpen" @close="comfortOpen = false" />
    </div>

    <div class="progress-track" aria-hidden="true">
      <div
        class="progress-fill"
        :style="{ transform: `scaleX(${Math.max(0.02, Math.min(1, scrollPercent / 100))})` }"
      />
    </div>
  </header>
</template>

<script setup lang="ts">
import { softCount } from '~/utils/decay'
import type { ReadAloudState } from '~/composables/useReadAloud'

defineProps<{
  unreadCount: number
  readAloud: ReadAloudState
  saved: boolean
  personal: boolean
  elevating: boolean
  originalUrl?: string | null
  scrollPercent: number
}>()

const emit = defineEmits<{
  back: []
  listen: []
  rsvp: []
  toggleSave: []
  elevate: []
}>()

const comfortOpen = ref(false)
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}
</script>
