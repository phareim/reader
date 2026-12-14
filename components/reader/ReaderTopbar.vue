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
        class="action-btn listen-trigger-btn"
        :class="{ active: readAloud !== 'idle' || listenOpen }"
        type="button"
        title="Listen (choose narrator)"
        :aria-label="listenAriaLabel"
        :aria-expanded="personal ? listenOpen : undefined"
        @click.stop="onListenTrigger"
      >
        <span
          v-if="readAloud !== 'idle' && activeVoice?.avatarUrl && !avatarBroken"
          class="topbar-narrator-avatar"
          :style="{ '--voice-accent': activeVoice.accentColor }"
        >
          <img
            :src="activeVoice.avatarUrl"
            :alt="activeVoice.firstName"
            width="18"
            height="18"
            decoding="async"
            @error="avatarBroken = true"
          >
        </span>
        <svg v-else class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
          <rect x="3" y="13" width="4" height="6" rx="1.5" />
          <rect x="17" y="13" width="4" height="6" rx="1.5" />
        </svg>

        <span class="action-label-text">{{ listenLabel }}</span>

        <span
          v-if="readAloud === 'preparing' || readAloud === 'buffering'"
          class="topbar-pulse-dot"
          aria-hidden="true"
        />
        <span
          v-else-if="readAloud === 'playing'"
          class="listen-eq listen-eq--compact"
          aria-hidden="true"
        ><i /><i /><i /></span>
        <svg
          v-else-if="personal"
          class="listen-chevron"
          :class="{ rotated: listenOpen }"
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
        @click.stop="toggleComfort"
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

      <Transition name="popover-fade">
        <ReaderListenPopover
          v-if="listenOpen && personal"
          :voices="voices"
          :studio3-live="studio3Live"
          :loading="loadingVoices"
          :read-aloud="readAloud"
          :active-voice-id="activeVoice?.id"
          :selected-voice-id="selectedVoiceId"
          @pick="onPickVoice"
          @stop="onStopListening"
          @close="listenOpen = false"
        />
      </Transition>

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
import type { TtsVoiceOption } from '~/composables/useTtsVoices'

const props = withDefaults(defineProps<{
  unreadCount: number
  readAloud: ReadAloudState
  voices?: TtsVoiceOption[]
  studio3Live?: boolean
  loadingVoices?: boolean
  activeVoice?: TtsVoiceOption | null
  selectedVoiceId?: string
  saved: boolean
  personal: boolean
  elevating: boolean
  originalUrl?: string | null
  scrollPercent: number
}>(), {
  voices: () => [],
  studio3Live: false,
  loadingVoices: false,
  activeVoice: null,
  selectedVoiceId: '',
})

const emit = defineEmits<{
  back: []
  listen: []
  openVoicePicker: []
  pickVoice: [voice: TtsVoiceOption]
  stopListen: []
  rsvp: []
  toggleSave: []
  elevate: []
}>()

const comfortOpen = ref(false)
const listenOpen = ref(false)
const avatarBroken = ref(false)

watch(() => props.activeVoice?.id, () => {
  avatarBroken.value = false
})

const listenLabel = computed(() => {
  if (props.readAloud === 'preparing' || props.readAloud === 'buffering') {
    return 'Preparing…'
  }
  if (props.readAloud === 'playing' || props.readAloud === 'paused') {
    return props.activeVoice?.kind === 'slopcore'
      ? props.activeVoice.firstName
      : 'Listening'
  }
  return 'Listen'
})

const listenAriaLabel = computed(() => {
  if (props.personal) {
    return props.readAloud === 'idle' ? 'Listen (choose narrator)' : `Listening with ${props.activeVoice?.name || 'Standard'} — switch or stop`
  }
  return props.readAloud === 'idle' ? 'Listen (read aloud)' : 'Stop reading aloud'
})

function onListenTrigger() {
  if (!props.personal) {
    emit('listen')
    return
  }
  comfortOpen.value = false
  listenOpen.value = !listenOpen.value
  if (listenOpen.value) emit('openVoicePicker')
}

function toggleComfort() {
  listenOpen.value = false
  comfortOpen.value = !comfortOpen.value
}

function onPickVoice(voice: TtsVoiceOption) {
  listenOpen.value = false
  emit('pickVoice', voice)
}

function onStopListening() {
  listenOpen.value = false
  emit('stopListen')
}

const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}
</script>

<style scoped>
.popover-fade-enter-active {
  transition: opacity 160ms cubic-bezier(0.2, 0, 0, 1), transform 180ms cubic-bezier(0.2, 0, 0, 1);
}
.popover-fade-leave-active {
  transition: opacity 120ms ease, transform 120ms ease;
}
.popover-fade-enter-from,
.popover-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}
</style>
