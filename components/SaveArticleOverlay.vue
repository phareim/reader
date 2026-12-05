<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-8 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Save article"
      @click.self="emit('close')"
    >
      <div class="juice-card w-full max-w-lg p-6 shadow-2xl">
        <header class="flex items-baseline justify-between gap-3">
          <MonoLabel dash class="text-ink">No feed here</MonoLabel>
        </header>
        <HairlineRule class="mt-3 mb-4" />

        <p class="text-sm text-mute">This looks like an article, not a feed. Save it to your shelf instead?</p>

        <div class="mt-4 rounded-[10px] border border-rule-card bg-paper-sunk p-4">
          <div class="font-reading text-lg font-medium text-ink">{{ article.title }}</div>
          <div v-if="article.author" class="mt-1 text-xs text-mute">{{ article.author }}</div>
          <div class="article-url mt-1.5 truncate">{{ article.url }}</div>
          <p v-if="article.description" class="mt-2.5 font-reading text-sm font-light text-body">{{ article.description }}</p>
        </div>

        <HairlineRule class="mt-6" />
        <div class="mt-4 flex justify-end gap-2.5">
          <ActionLabel :disabled="saving" @click="emit('close')">Cancel</ActionLabel>
          <ActionLabel accent :disabled="saving" @click="emit('save')">{{ saving ? 'Saving…' : 'Save article' }}</ActionLabel>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import type { DetectedArticle } from '~/composables/useFeeds'

defineProps<{ article: DetectedArticle; saving: boolean }>()
const emit = defineEmits<{ save: []; close: [] }>()

function onWindowKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onWindowKey))
onUnmounted(() => window.removeEventListener('keydown', onWindowKey))
</script>

<style scoped>
.article-url {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
}
</style>
