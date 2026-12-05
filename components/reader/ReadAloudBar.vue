<template>
  <Transition name="listen">
    <div
      v-if="state !== 'idle'"
      class="listen-bar"
      role="region"
      aria-label="Read-aloud player"
    >
      <button
        class="listen-play"
        type="button"
        :disabled="state === 'loading'"
        :aria-label="state === 'playing' ? 'Pause' : 'Resume'"
        @click="emit('togglePause')"
      >
        <svg v-if="state === 'playing'" class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="6" y="5" width="4" height="14" />
          <rect x="14" y="5" width="4" height="14" />
        </svg>
        <svg v-else class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 5 19 12 7 19 7 5" />
        </svg>
      </button>

      <button
        class="action-btn icon-only"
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

      <div class="listen-info">
        <div class="listen-title">
          {{ state === 'loading' ? 'Loading voice…' : title || `Passage ${index + 1} of ${count}` }}
        </div>
        <div class="listen-scrubber" aria-hidden="true">
          <div class="listen-progress" :style="{ width: `${Math.max(2, Math.min(100, progress))}%` }" />
        </div>
      </div>

      <button
        class="action-btn icon-only"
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

      <button
        class="listen-speed"
        type="button"
        title="Playback speed"
        :aria-label="`Playback speed ${formattedRate}`"
        @click="emit('cycleRate')"
      >{{ formattedRate }}</button>

      <button
        class="action-btn icon-only"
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
  </Transition>
</template>

<script setup lang="ts">
import type { ReadAloudState, TtsRate } from '~/composables/useReadAloud'

const props = defineProps<{
  state: ReadAloudState
  title?: string | null
  index: number
  count: number
  progress: number
  rate: TtsRate
}>()

const emit = defineEmits<{
  togglePause: []
  skip: [delta: number]
  cycleRate: []
  stop: []
}>()

const formattedRate = computed(() => `${props.rate % 1 === 0 ? `${props.rate}.0` : props.rate}×`)
</script>

<style scoped>
.listen-enter-active,
.listen-leave-active {
  transition: opacity 200ms ease, transform 200ms ease;
}
.listen-enter-from,
.listen-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(14px);
}
</style>
