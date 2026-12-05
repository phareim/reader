<template>
  <Teleport to="body">
    <div
      class="rsvp-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Speed read"
      @click.self="emit('close')"
    >
      <div class="rsvp-box">
        <header class="rsvp-head">
          <span>
            Speed read · <strong class="font-medium text-ink">{{ wpm }} wpm</strong>
            <span class="ml-2 text-faint">{{ index + 1 }}/{{ words.length }}</span>
          </span>
          <ActionLabel aria-label="Close" @click="emit('close')">Close</ActionLabel>
        </header>

        <!-- Fixed-pivot stage: ORP letter stays centered on the hairline axis -->
        <button
          type="button"
          class="rsvp-stage select-none outline-none"
          :aria-label="playing ? 'Pause' : 'Play'"
          @click="toggle"
        >
          <div class="rsvp-word w-full text-ink" aria-live="off">
            <span class="pre">{{ pre }}</span
            ><span class="orp">{{ orp }}</span
            ><span class="post">{{ post }}</span>
          </div>
        </button>

        <div class="flex items-center justify-between text-xs text-mute">
          <span>{{ done ? 'Done' : playing ? 'Reading…' : 'Tap the word or press space' }}</span>
          <span>{{ Math.round(progressPercent) }}%</span>
        </div>

        <div class="h-[2px] w-full overflow-hidden rounded-full bg-rule" aria-hidden="true">
          <div class="h-full bg-accent-ink transition-[width] duration-100" :style="{ width: progressPercent + '%' }" />
        </div>

        <div class="rsvp-controls">
          <div class="flex items-center gap-2">
            <ActionLabel v-if="done" accent aria-label="Restart" @click="restart">Restart</ActionLabel>
            <ActionLabel v-else accent :aria-label="playing ? 'Pause' : 'Play'" @click="toggle">
              {{ playing ? 'Pause' : 'Play' }}
            </ActionLabel>
          </div>
          <div class="flex items-center gap-2">
            <ActionLabel aria-label="Slower" @click="adjustWpm(-RSVP.WPM_STEP)">Slower</ActionLabel>
            <ActionLabel aria-label="Faster" @click="adjustWpm(RSVP.WPM_STEP)">Faster</ActionLabel>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { RSVP, orpIndex, wordDelayMs } from '~/utils/rsvp'

const props = defineProps<{ words: string[] }>()
const emit = defineEmits<{ close: [] }>()

const WPM_KEY = 'reader:rsvpWpm'

const index = ref(0)
const playing = ref(false)
const wpm = ref<number>(RSVP.WPM_DEFAULT)
const done = ref(false)

const word = computed(() => props.words[index.value] ?? '')
const orpAt = computed(() => orpIndex(word.value))
const pre = computed(() => word.value.slice(0, orpAt.value))
const orp = computed(() => word.value.slice(orpAt.value, orpAt.value + 1))
const post = computed(() => word.value.slice(orpAt.value + 1))
const progressPercent = computed(() =>
  props.words.length ? ((index.value + 1) / props.words.length) * 100 : 0,
)

let timer: ReturnType<typeof setTimeout> | null = null

function clearTimer() {
  if (timer) { clearTimeout(timer); timer = null }
}

function schedule() {
  clearTimer()
  timer = setTimeout(() => {
    if (index.value < props.words.length - 1) {
      index.value++
      schedule()
    } else {
      playing.value = false
      done.value = true
    }
  }, wordDelayMs(word.value, wpm.value))
}

function play() {
  if (!props.words.length) return
  if (done.value) { index.value = 0; done.value = false }
  playing.value = true
  schedule()
}

function pause() {
  playing.value = false
  clearTimer()
}

function toggle() {
  playing.value ? pause() : play()
}

function restart() {
  index.value = 0
  done.value = false
  play()
}

function skip(delta: number) {
  index.value = Math.min(Math.max(index.value + delta, 0), props.words.length - 1)
  if (done.value && delta < 0) done.value = false
  if (playing.value) schedule()
}

function adjustWpm(delta: number) {
  wpm.value = Math.min(Math.max(wpm.value + delta, RSVP.WPM_MIN), RSVP.WPM_MAX)
}

watch(wpm, (v) => {
  if (playing.value) schedule()
  try { localStorage.setItem(WPM_KEY, String(v)) } catch { /* private mode */ }
})

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === ' ') { e.preventDefault(); toggle() }
  else if (e.key === 'Escape') { e.preventDefault(); emit('close') }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); skip(-RSVP.SKIP_WORDS) }
  else if (e.key === 'ArrowRight') { e.preventDefault(); skip(RSVP.SKIP_WORDS) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); adjustWpm(RSVP.WPM_STEP) }
  else if (e.key === 'ArrowDown') { e.preventDefault(); adjustWpm(-RSVP.WPM_STEP) }
}

onMounted(() => {
  try {
    const stored = Number(localStorage.getItem(WPM_KEY))
    if (stored >= RSVP.WPM_MIN && stored <= RSVP.WPM_MAX) wpm.value = stored
  } catch { /* private mode */ }
  window.addEventListener('keydown', onKey)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  clearTimer()
})
</script>

<style scoped>
.rsvp-overlay {
  position: fixed;
  inset: 0;
  background: rgba(12, 11, 13, 0.92);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 60;
  padding: 24px;
}

.rsvp-box {
  width: min(560px, 100%);
  background: var(--bg-surface);
  border: 1px solid var(--rule-card);
  border-radius: var(--radius-card);
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.rsvp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  color: var(--ink-secondary);
}

.rsvp-stage {
  height: 132px;
  width: 100%;
  background: var(--bg-well);
  border: 1px solid var(--rule-card);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-reading);
  font-size: 38px;
  font-weight: 400;
  letter-spacing: -0.5px;
  color: var(--ink-primary);
  position: relative;
  cursor: pointer;
}

.rsvp-stage::before,
.rsvp-stage::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 1px;
  height: 14px;
  background: var(--rule-quote);
}

.rsvp-stage::before { top: 10px; }
.rsvp-stage::after { bottom: 10px; }

.rsvp-word {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: baseline;
  white-space: pre;
}

.rsvp-word .pre { text-align: right; }
.rsvp-word .post { text-align: left; }
.rsvp-word .orp { color: var(--accent-lime); }

.rsvp-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
</style>
