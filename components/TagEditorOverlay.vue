<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Edit tags"
      @click.self="emit('close')"
    >
      <div class="juice-card w-full max-w-lg p-6 shadow-2xl">
        <header class="flex items-baseline justify-between gap-3">
          <MonoLabel dash class="text-ink">Tags</MonoLabel>
          <span class="min-w-0 truncate text-sm font-medium text-mute">{{ feed.title }}</span>
        </header>
        <HairlineRule class="mt-3 mb-5" />

        <div v-if="draft.length" class="flex flex-wrap gap-2">
          <button
            v-for="tag in draft"
            :key="tag"
            type="button"
            class="tag-chip juice-chip active"
            :aria-label="`Remove tag ${tag}`"
            @click="removeTag(tag)"
          >{{ tag }}&nbsp;&times;</button>
        </div>
        <MonoLabel v-else>No tags</MonoLabel>

        <input
          ref="inputEl"
          v-model="query"
          type="text"
          placeholder="Type to add or filter…"
          aria-autocomplete="list"
          class="juice-input mt-5"
          @keydown="onInputKey"
        >

        <ul v-if="suggestions.length" class="mt-3 max-h-48 divide-y divide-rule overflow-y-auto rounded-[10px] border border-rule-card bg-paper-sunk">
          <li v-for="(tag, i) in suggestions" :key="tag">
            <button
              type="button"
              class="suggestion w-full px-3.5 py-2 text-left text-xs font-medium transition-colors"
              :class="i === highlight ? 'bg-paper-hover text-accent-ink' : 'text-mute hover:bg-paper-pill hover:text-ink'"
              @click="addTag(tag)"
            >{{ tag }}</button>
          </li>
        </ul>

        <HairlineRule class="mt-6" />
        <div class="mt-4 flex justify-end gap-2.5">
          <ActionLabel @click="emit('close')">Cancel</ActionLabel>
          <ActionLabel accent @click="emit('save', [...draft])">Save</ActionLabel>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type { Feed } from '~/types'

const props = defineProps<{ feed: Feed; allTags: string[] }>()
const emit = defineEmits<{ close: []; save: [tags: string[]] }>()

const draft = ref<string[]>([...props.feed.tags])
const query = ref('')
const highlight = ref(-1)
const inputEl = ref<HTMLInputElement | null>(null)

const suggestions = computed(() => {
  const q = query.value.trim().toLowerCase()
  const selected = new Set(draft.value.map((t) => t.toLowerCase()))
  return props.allTags
    .filter((t) => !selected.has(t.toLowerCase()))
    .filter((t) => !q || t.toLowerCase().includes(q))
})

watch(query, () => { highlight.value = -1 })

function addTag(raw: string) {
  const tag = raw.trim()
  if (!tag) return
  if (!draft.value.some((t) => t.toLowerCase() === tag.toLowerCase())) {
    draft.value = [...draft.value, tag]
  }
  query.value = ''
  highlight.value = -1
}

function removeTag(tag: string) {
  draft.value = draft.value.filter((t) => t !== tag)
}

function onInputKey(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    if (highlight.value >= 0 && suggestions.value[highlight.value]) {
      addTag(suggestions.value[highlight.value])
    } else {
      addTag(query.value)
    }
  } else if (e.key === ',') {
    e.preventDefault()
    addTag(query.value)
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    const len = suggestions.value.length
    if (len) highlight.value = (highlight.value + 1) % len
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    const len = suggestions.value.length
    if (len) highlight.value = (highlight.value - 1 + len) % len
  } else if (e.key === 'Backspace' && query.value === '' && draft.value.length) {
    removeTag(draft.value[draft.value.length - 1])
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
