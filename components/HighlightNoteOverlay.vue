<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Add a note"
      @click.self="emit('close')"
    >
      <div class="juice-card w-full max-w-lg p-6 shadow-2xl">
        <header class="flex items-baseline justify-between gap-3">
          <MonoLabel dash class="text-ink">Highlight</MonoLabel>
          <MonoLabel>Optional note</MonoLabel>
        </header>
        <HairlineRule class="mt-3 mb-5" />

        <blockquote class="rounded-r-[8px] border-l-2 border-accent bg-paper-sunk py-3 pl-4 pr-3 font-reading text-base font-light italic text-ink">
          {{ quote }}
        </blockquote>

        <!-- Live-marked note input: transparent textarea over a hashtag-highlighted mirror -->
        <div class="relative mt-5 rounded-[8px] border border-rule-segment bg-paper-sunk px-3.5 py-2.5 focus-within:border-accent-ink">
          <div
            ref="mirrorEl"
            aria-hidden="true"
            class="note-mirror pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-3.5 py-2.5 text-sm leading-relaxed text-ink"
            v-html="draftHtml"
          />
          <textarea
            ref="inputEl"
            v-model="draft"
            rows="3"
            placeholder="A note — use #tags to file it in SFL…"
            class="note-input relative w-full resize-none bg-transparent text-sm leading-relaxed text-transparent placeholder:text-faint outline-none"
            @keydown="onKey"
            @scroll="syncScroll"
          />
        </div>

        <HairlineRule class="mt-6" />
        <div class="mt-4 flex justify-end gap-2.5">
          <ActionLabel :disabled="saving" @click="emit('close')">Cancel</ActionLabel>
          <ActionLabel accent :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save' }}</ActionLabel>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, watch, nextTick } from 'vue'
import { renderNoteHtml } from '~/utils/hashtags'

const props = defineProps<{ quote: string; saving?: boolean }>()
const emit = defineEmits<{ close: []; save: [note: string] }>()

const draft = ref('')
const inputEl = ref<HTMLTextAreaElement | null>(null)
const mirrorEl = ref<HTMLElement | null>(null)

const draftHtml = computed(() => renderNoteHtml(draft.value) + '\u200B')

function syncScroll() {
  if (mirrorEl.value && inputEl.value) mirrorEl.value.scrollTop = inputEl.value.scrollTop
}
watch(draft, () => nextTick(syncScroll))

function save() {
  if (props.saving) return
  emit('save', draft.value.trim())
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    save()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

function onWindowKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKey)
  inputEl.value?.focus()
})
onUnmounted(() => window.removeEventListener('keydown', onWindowKey))
</script>

<style scoped>
.note-input {
  caret-color: var(--ink-primary);
}
.note-input::selection {
  background: rgba(213, 247, 119, 0.22);
}
.note-mirror :deep(.note-tag) {
  color: var(--accent-dot);
  text-shadow: 0 0 0.6px currentColor;
}
</style>
