<template>
  <div
    ref="popoverEl"
    class="type-popover"
    role="dialog"
    aria-label="Reading comfort"
  >
    <div class="popover-row">
      <span class="popover-label">Text size</span>
      <div class="seg-control">
        <button
          v-for="opt in PROSE_SIZES"
          :key="opt.value"
          type="button"
          class="seg-btn"
          :class="{ active: proseSize === opt.value }"
          :aria-pressed="proseSize === opt.value"
          @click="setProseSize(opt.value)"
        >{{ opt.label }}</button>
      </div>
    </div>

    <div class="popover-row">
      <span class="popover-label">Column width</span>
      <div class="seg-control two-col">
        <button
          v-for="opt in COLUMN_WIDTHS"
          :key="opt.value"
          type="button"
          class="seg-btn"
          :class="{ active: columnWidth === opt.value }"
          :aria-pressed="columnWidth === opt.value"
          @click="setColumnWidth(opt.value)"
        >{{ opt.label }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { PROSE_SIZES, COLUMN_WIDTHS } from '~/composables/useReadingComfort'

const emit = defineEmits<{ close: [] }>()
const { proseSize, columnWidth, setProseSize, setColumnWidth } = useReadingComfort()
const popoverEl = ref<HTMLElement | null>(null)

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
  // Defer binding so the click that opened the popover doesn't close it immediately.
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
