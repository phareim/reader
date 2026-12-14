<template>
  <Transition name="listen">
    <div
      v-if="state !== 'idle'"
      class="listen-bar"
      :class="{
        'is-processing': isBusy,
        'is-ready-pulse': justReady,
      }"
      :style="{ '--voice-accent': activeVoice?.accentColor || '#d4f851' }"
      role="region"
      aria-label="Read-aloud player"
    >
      <!-- Inline upward narrator switcher -->
      <Transition name="switcher-up">
        <ReaderListenPopover
          v-if="switcherOpen && voices.length > 1"
          placement="up"
          :voices="voices"
          :studio3-live="studio3Live"
          :loading="loadingVoices"
          :read-aloud="state"
          :active-voice-id="activeVoice?.id"
          :selected-voice-id="activeVoice?.id"
          @pick="onPickVoice"
          @stop="onStopFromSwitcher"
          @close="switcherOpen = false"
        />
      </Transition>

      <!-- Row 1: Narrator avatar + live status / active sentence + follow pill + close -->
      <div class="listen-top">
        <button
          type="button"
          class="listen-narrator-btn"
          :class="{ 'can-switch': voices.length > 1 }"
          :title="voices.length > 1 ? `Narrator: ${narratorName} (click to switch)` : narratorName"
          :aria-label="voices.length > 1 ? `Switch narrator (currently ${narratorName})` : narratorName"
          :aria-expanded="voices.length > 1 ? switcherOpen : undefined"
          @click.stop="toggleSwitcher"
        >
          <span class="listen-avatar-ring" :class="{ spinning: isBusy, ready: justReady }">
            <svg v-if="isBusy" class="listen-ring-svg" viewBox="0 0 42 42" aria-hidden="true">
              <circle class="listen-ring-track" cx="21" cy="21" r="19" />
              <circle class="listen-ring-arc" cx="21" cy="21" r="19" />
            </svg>
            <img
              v-if="activeVoice?.avatarUrl && !avatarBroken"
              :src="activeVoice.avatarUrl"
              :alt="narratorName"
              class="listen-avatar-img"
              width="34"
              height="34"
              decoding="async"
              @error="avatarBroken = true"
            >
            <span v-else class="listen-avatar-fallback">
              <svg v-if="activeVoice?.kind !== 'slopcore'" class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
                <rect x="3" y="13" width="4" height="6" rx="1.5" />
                <rect x="17" y="13" width="4" height="6" rx="1.5" />
              </svg>
              <template v-else>{{ initials }}</template>
            </span>
          </span>
        </button>

        <div class="listen-info">
          <div class="listen-meta-row">
            <span class="listen-narrator-name">{{ narratorName }}</span>
            <span v-if="justReady && state === 'playing'" class="listen-badge listen-badge--ready">Ready</span>
            <span v-else-if="isBusy" class="listen-badge listen-badge--busy">Processing</span>
            <span v-else-if="engineLabel" class="listen-badge">{{ engineLabel }}</span>
            <span class="listen-counter">
              {{ index + 1 }}/{{ count }}<template v-if="bufferedAhead > 0"> · {{ bufferedCount }} ready</template>
            </span>
          </div>

          <div class="listen-snippet" :class="{ muted: isBusy }">
            {{ statusText || title || `Passage ${index + 1} of ${count}` }}
          </div>
        </div>

        <button
          v-if="followPausedByUser"
          type="button"
          class="listen-follow-pill"
          title="Jump back to currently spoken text"
          @click="emit('resumeFollow')"
        >
          <svg class="ico-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
          <span>Follow</span>
        </button>

        <button
          class="listen-ctrl-btn listen-close-btn"
          type="button"
          title="Close player"
          aria-label="Close player"
          @click="emit('stop')"
        >
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <!-- Row 2: Interactive dual-layer scrubber (buffered + played + processing shimmer) -->
      <div
        ref="scrubberEl"
        class="listen-scrubber-hit"
        role="slider"
        tabindex="0"
        aria-label="Article audio position"
        :aria-valuemin="0"
        :aria-valuemax="100"
        :aria-valuenow="Math.round(progress)"
        @click="onScrubClick"
        @keydown.left.prevent="emit('skip', -1)"
        @keydown.right.prevent="emit('skip', 1)"
      >
        <div class="listen-scrubber">
          <div v-if="state === 'preparing'" class="listen-scrubber-shimmer" />
          <div
            class="listen-buffered"
            :style="{ width: `${Math.max(0, Math.min(100, bufferedProgress))}%` }"
          />
          <div
            class="listen-progress"
            :style="{ width: `${Math.max(state === 'preparing' ? 0 : 1.5, Math.min(100, progress))}%` }"
          />
        </div>
      </div>

      <!-- Row 3: Time + Speed | Prev / Play-Pause / Next | Auto-follow toggle -->
      <div class="listen-controls">
        <div class="listen-controls-left">
          <span class="listen-time">
            {{ formattedElapsed }}<span class="listen-time-sep">/</span>{{ formattedTotal }}
          </span>
          <button
            class="listen-speed"
            type="button"
            title="Playback speed"
            :aria-label="`Playback speed ${formattedRate}`"
            @click="emit('cycleRate')"
          >{{ formattedRate }}</button>
        </div>

        <div class="listen-controls-center">
          <button
            class="listen-ctrl-btn"
            type="button"
            :disabled="index === 0"
            title="Previous passage"
            aria-label="Previous passage"
            @click="emit('skip', -1)"
          >
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="19 20 9 12 19 4 19 20" />
              <line x1="5" y1="19" x2="5" y2="5" />
            </svg>
          </button>

          <button
            class="listen-play"
            type="button"
            :disabled="state === 'preparing'"
            :aria-label="state === 'playing' ? 'Pause' : 'Resume'"
            @click="emit('togglePause')"
          >
            <span class="listen-play-icon" :class="{ visible: isBusy }">
              <span class="listen-play-spinner" aria-hidden="true" />
            </span>
            <span class="listen-play-icon" :class="{ visible: !isBusy && state === 'playing' }">
              <svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            </span>
            <span class="listen-play-icon listen-play-icon--optical" :class="{ visible: !isBusy && state !== 'playing' }">
              <svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="7 5 19 12 7 19 7 5" />
              </svg>
            </span>
          </button>

          <button
            class="listen-ctrl-btn"
            type="button"
            :disabled="index >= count - 1"
            title="Next passage"
            aria-label="Next passage"
            @click="emit('skip', 1)"
          >
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="5 4 15 12 5 20 5 4" />
              <line x1="19" y1="5" x2="19" y2="19" />
            </svg>
          </button>
        </div>

        <div class="listen-controls-right">
          <button
            class="listen-ctrl-btn listen-follow-toggle"
            :class="{ active: autoFollow && !followPausedByUser }"
            type="button"
            :title="autoFollow && !followPausedByUser ? 'Auto-scroll following text (click to pause)' : 'Auto-scroll paused (click to follow text)'"
            :aria-label="autoFollow && !followPausedByUser ? 'Auto-scroll enabled' : 'Enable auto-scroll'"
            :aria-pressed="autoFollow && !followPausedByUser"
            @click="emit('toggleFollow')"
          >
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="4" y1="7" x2="14" y2="7" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17" x2="11" y2="17" />
              <polyline points="16 15 19 18 22 15" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { formatDuration } from '~/utils/tts'
import type { ReadAloudState, TtsRate } from '~/composables/useReadAloud'
import type { TtsVoiceOption } from '~/composables/useTtsVoices'

const props = withDefaults(defineProps<{
  state: ReadAloudState
  title?: string | null
  statusText?: string
  engineLabel?: string
  justReady?: boolean
  activeVoice?: TtsVoiceOption | null
  voices?: TtsVoiceOption[]
  studio3Live?: boolean
  loadingVoices?: boolean
  index: number
  count: number
  progress: number
  bufferedCount?: number
  bufferedProgress?: number
  elapsedSec?: number
  totalSec?: number
  rate: TtsRate
  autoFollow?: boolean
  followPausedByUser?: boolean
}>(), {
  statusText: '',
  engineLabel: '',
  justReady: false,
  activeVoice: null,
  voices: () => [],
  studio3Live: false,
  loadingVoices: false,
  bufferedCount: 0,
  bufferedProgress: 0,
  elapsedSec: 0,
  totalSec: 0,
  autoFollow: true,
  followPausedByUser: false,
})

const emit = defineEmits<{
  togglePause: []
  skip: [delta: number]
  seek: [fraction: number]
  cycleRate: []
  pickVoice: [voice: TtsVoiceOption]
  openVoicePicker: []
  resumeFollow: []
  toggleFollow: []
  stop: []
}>()

const scrubberEl = ref<HTMLElement | null>(null)
const switcherOpen = ref(false)
const avatarBroken = ref(false)

watch(() => props.activeVoice?.id, () => {
  avatarBroken.value = false
})
watch(() => props.state, (s) => {
  if (s === 'idle') switcherOpen.value = false
})

const isBusy = computed(() => props.state === 'preparing' || props.state === 'buffering')
const narratorName = computed(() => props.activeVoice?.name || 'Standard')
const initials = computed(() => {
  const parts = narratorName.value.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?'
})
const bufferedAhead = computed(() => Math.max(0, props.bufferedCount - (props.index + 1)))
const formattedRate = computed(() => `${props.rate % 1 === 0 ? `${props.rate}.0` : props.rate}×`)
const formattedElapsed = computed(() => formatDuration(props.elapsedSec))
const formattedTotal = computed(() => formatDuration(props.totalSec))

function toggleSwitcher() {
  if (props.voices.length <= 1) return
  switcherOpen.value = !switcherOpen.value
  if (switcherOpen.value) emit('openVoicePicker')
}

function onPickVoice(voice: TtsVoiceOption) {
  switcherOpen.value = false
  emit('pickVoice', voice)
}

function onStopFromSwitcher() {
  switcherOpen.value = false
  emit('stop')
}

function onScrubClick(e: MouseEvent) {
  const el = scrubberEl.value
  if (!el || props.state === 'preparing') return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  emit('seek', frac)
}
</script>

<style scoped>
.listen-enter-active {
  transition: opacity 220ms cubic-bezier(0.2, 0, 0, 1), transform 240ms cubic-bezier(0.2, 0, 0, 1);
}
.listen-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}
.listen-enter-from,
.listen-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(12px);
}

.switcher-up-enter-active {
  transition: opacity 160ms cubic-bezier(0.2, 0, 0, 1), transform 180ms cubic-bezier(0.2, 0, 0, 1);
}
.switcher-up-leave-active {
  transition: opacity 120ms ease, transform 120ms ease;
}
.switcher-up-enter-from,
.switcher-up-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}
</style>
