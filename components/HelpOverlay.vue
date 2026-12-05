<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-5 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <CardFrame class="flex max-h-[85dvh] w-full max-w-md flex-col p-6 shadow-2xl">
        <div class="flex items-center justify-between">
          <MonoLabel dash class="text-ink">Keyboard shortcuts</MonoLabel>
          <ActionLabel @click="emit('close')">Close</ActionLabel>
        </div>
        <HairlineRule class="mt-4" />
        <div class="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <table class="w-full text-sm">
            <tbody>
              <tr v-for="row in keys" :key="row[0]" class="border-b border-rule last:border-0">
                <td class="py-2 pr-4"><span class="kbd">{{ row[0] }}</span></td>
                <td class="py-2 text-body">{{ row[1] }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </CardFrame>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ open: boolean; mode?: 'deck' | 'grid' }>(), {
  mode: 'deck',
})
const emit = defineEmits<{ close: [] }>()

const readerKeys = [
  ['esc (reader)', 'Back'],
  ['r / x / e (reader)', 'Mark read, on to the next'],
  ['j / k (reader)', 'Next · previous unread'],
  ['s (reader)', 'Save to Shelf'],
  ['o / v (reader)', 'Open original'],
  ['shift + e (reader)', 'Elevate to SFL'],
  ['h (reader)', 'Highlight selection'],
  ['g (reader)', 'Mark a good read'],
  ['w / l (reader)', 'Speed-read · Listen'],
]

const deckKeys = [
  ['← / x / e', 'Mark read'],
  ['→', 'Save to Shelf'],
  ['↑', 'Elevate to SFL'],
  ['↓ / j', 'Skip — back of the deck'],
  ['k', 'Bring previous card back'],
  ['o / Enter / tap', 'Open reader'],
  ['u', 'Undo last action'],
  ['shift + r', 'Sync all feeds'],
  ['/', 'Search'],
  ['⌘ shift p / ⌘ k', 'Command palette'],
  ...readerKeys,
  ['?', 'This sheet'],
]

const gridKeys = [
  ['swipe ←', 'Mark read'],
  ['swipe →', 'Save to Shelf'],
  ['tap', 'Open reader'],
  ['u', 'Undo last action'],
  ['shift + r', 'Sync all feeds'],
  ['/', 'Search'],
  ['⌘ shift p / ⌘ k', 'Command palette'],
  ...readerKeys,
  ['?', 'This sheet'],
]

const keys = computed(() => (props.mode === 'grid' ? gridKeys : deckKeys))
</script>
