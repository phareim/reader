<template>
  <div
    ref="popoverEl"
    class="listen-popover"
    :class="{ 'listen-popover--up': placement === 'up' }"
    role="dialog"
    aria-label="Choose narrator"
  >
    <div class="listen-popover-head">
      <span class="popover-label">Narrator</span>
      <span v-if="slopcoreVoices.length" class="listen-status-pill" :class="{ live: studio3Live }">
        <span class="listen-status-dot" aria-hidden="true" />
        <span>{{ studio3Live ? 'SlopCore live' : 'Cloud studio' }}</span>
      </span>
    </div>

    <div v-if="loading && !voices.length" class="listen-popover-loading">
      Loading voices…
    </div>

    <div v-else class="listen-voice-list">
      <template v-if="slopcoreVoices.length">
        <button
          v-for="(voice, idx) in slopcoreVoices"
          :key="voice.id"
          type="button"
          class="listen-voice-row"
          :class="{
            active: isCurrentVoice(voice),
            selected: isSelectedVoice(voice),
          }"
          :style="{ '--voice-accent': voice.accentColor, '--stagger': `${Math.min(idx, 6) * 20}ms` }"
          @click="emit('pick', voice)"
        >
          <span class="listen-voice-avatar" :class="{ ringed: isCurrentVoice(voice) }">
            <img
              v-if="voice.avatarUrl && !brokenAvatars[voice.handle]"
              :src="voice.avatarUrl"
              :alt="voice.name"
              width="36"
              height="36"
              decoding="async"
              @error="markBroken(voice.handle)"
            >
            <span v-else class="listen-voice-initials">{{ initialsFor(voice.name) }}</span>
          </span>

          <span class="listen-voice-meta">
            <span class="listen-voice-name-row">
              <span class="listen-voice-name">{{ voice.name }}</span>
              <span v-if="voice.engine === 'chatterbox'" class="listen-voice-tag">Cloned</span>
            </span>
            <span class="listen-voice-tagline">{{ voice.tagline }}</span>
          </span>

          <span class="listen-voice-state" aria-hidden="true">
            <span v-if="isCurrentVoice(voice) && (readAloud === 'preparing' || readAloud === 'buffering')" class="listen-mini-spin" />
            <span v-else-if="isCurrentVoice(voice) && readAloud === 'playing'" class="listen-eq">
              <i /><i /><i />
            </span>
            <svg v-else class="ico listen-voice-play" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="8 5 19 12 8 19 8 5" />
            </svg>
          </span>
        </button>

        <div class="listen-popover-divider" role="separator" />
      </template>

      <button
        v-for="voice in defaultVoices"
        :key="voice.id"
        type="button"
        class="listen-voice-row listen-voice-row--standard"
        :class="{
          active: isCurrentVoice(voice),
          selected: isSelectedVoice(voice),
        }"
        @click="emit('pick', voice)"
      >
        <span class="listen-voice-avatar listen-voice-avatar--standard">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
            <rect x="3" y="13" width="4" height="6" rx="1.5" />
            <rect x="17" y="13" width="4" height="6" rx="1.5" />
          </svg>
        </span>

        <span class="listen-voice-meta">
          <span class="listen-voice-name-row">
            <span class="listen-voice-name">{{ voice.name }}</span>
          </span>
          <span class="listen-voice-tagline">{{ voice.tagline }}</span>
        </span>

        <span class="listen-voice-state" aria-hidden="true">
          <span v-if="isCurrentVoice(voice) && (readAloud === 'preparing' || readAloud === 'buffering')" class="listen-mini-spin" />
          <span v-else-if="isCurrentVoice(voice) && readAloud === 'playing'" class="listen-eq">
            <i /><i /><i />
          </span>
          <svg v-else class="ico listen-voice-play" viewBox="0 0 24 24" fill="currentColor">
            <polygon points="8 5 19 12 8 19 8 5" />
          </svg>
        </span>
      </button>
    </div>

    <div v-if="readAloud !== 'idle'" class="listen-popover-foot">
      <button type="button" class="listen-stop-btn" @click="emit('stop')">
        Stop listening
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ReadAloudState } from '~/composables/useReadAloud'
import type { TtsVoiceOption } from '~/composables/useTtsVoices'

const props = withDefaults(defineProps<{
  voices: TtsVoiceOption[]
  studio3Live: boolean
  loading?: boolean
  readAloud: ReadAloudState
  activeVoiceId?: string
  selectedVoiceId?: string
  placement?: 'down' | 'up'
}>(), {
  loading: false,
  activeVoiceId: '',
  selectedVoiceId: '',
  placement: 'down',
})

const emit = defineEmits<{
  pick: [voice: TtsVoiceOption]
  stop: []
  close: []
}>()

const popoverEl = ref<HTMLElement | null>(null)
const brokenAvatars = ref<Record<string, boolean>>({})

const slopcoreVoices = computed(() => props.voices.filter((v) => v.kind === 'slopcore'))
const defaultVoices = computed(() => props.voices.filter((v) => v.kind !== 'slopcore'))

function isCurrentVoice(voice: TtsVoiceOption): boolean {
  return props.readAloud !== 'idle' && (props.activeVoiceId === voice.id || props.activeVoiceId === voice.handle)
}

function isSelectedVoice(voice: TtsVoiceOption): boolean {
  return props.readAloud === 'idle' && (props.selectedVoiceId === voice.id || props.selectedVoiceId === voice.handle)
}

function initialsFor(name: string): string {
  const parts = (name || '?').trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?'
}

function markBroken(handle: string) {
  brokenAvatars.value = { ...brokenAvatars.value, [handle]: true }
}

function onDocClick(e: MouseEvent) {
  if (!popoverEl.value) return
  if (!popoverEl.value.contains(e.target as Node)) {
    emit('close')
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    emit('close')
  }
}

onMounted(() => {
  setTimeout(() => {
    document.addEventListener('click', onDocClick)
    window.addEventListener('keydown', onKey)
  }, 0)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  window.removeEventListener('keydown', onKey)
})
</script>
