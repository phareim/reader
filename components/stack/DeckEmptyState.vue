<template>
  <div class="juice-card flex h-full w-full flex-col items-center justify-center gap-5 px-8 py-12 text-center">
    <span class="caught-badge" aria-hidden="true">
      <span class="lime-dot" />
      <span>{{ noFeeds ? 'No sources' : 'Caught up' }}</span>
    </span>
    <template v-if="noFeeds">
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        Nothing here yet. Add your first feed and the deck fills itself.
      </p>
      <ActionLabel accent @click="navigateTo('/sources')">Add a source</ActionLabel>
    </template>
    <template v-else-if="filteredOutCount && filteredOutCount > 0">
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        Caught up on today’s picks. {{ filteredOutCount }} lower-priority
        {{ filteredOutCount === 1 ? 'item is' : 'items are' }} waiting in All.
      </p>
      <div class="flex flex-wrap items-center justify-center gap-2.5">
        <ActionLabel @click="emit('showAll')">Show all ({{ filteredOutCount }})</ActionLabel>
        <NuxtLink to="/taste" class="btn-subtle text-xs">Tune taste</NuxtLink>
      </div>
    </template>
    <template v-else>
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        All caught up. The next good thing will arrive on its own time.
      </p>

      <!-- One unhurried whisper from Petter's archive in the quiet pause -->
      <aside v-if="gem" class="archive-whisper" aria-label="From your archive">
        <span class="archive-whisper__meta">From your archive · {{ gem.sourceLabel }} · {{ gem.age }}</span>
        <NuxtLink
          v-if="gem.source === 'reader' && gem.meta?.articleId"
          :to="`/article/${gem.meta.articleId}`"
          class="archive-whisper__title"
          @click="trackOpen"
        >{{ gem.title }}</NuxtLink>
        <a
          v-else-if="gem.url"
          :href="gem.url"
          target="_blank"
          rel="noopener noreferrer"
          class="archive-whisper__title"
          @click="trackOpen"
        >{{ gem.title }}</a>
        <span v-else class="archive-whisper__title">{{ gem.title }}</span>
        <p v-if="showExcerpt" class="archive-whisper__excerpt">{{ gem.excerpt }}</p>
        <div class="archive-whisper__actions">
          <button type="button" class="archive-whisper__act" @click="another">Another</button>
          <button type="button" class="archive-whisper__act" @click="rest">Rest</button>
          <a href="https://ekko.phareim.no" target="_blank" rel="noopener noreferrer" class="archive-whisper__act">ekko &rarr;</a>
        </div>
      </aside>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'

interface DriftGem {
  key: string
  source: string
  sourceLabel: string
  title: string
  excerpt: string
  url: string | null
  age: string
  meta?: { articleId?: number }
}

const props = defineProps<{ noFeeds?: boolean; filteredOutCount?: number; personal?: boolean }>()
const emit = defineEmits<{ showAll: [] }>()

const gem = ref<DriftGem | null>(null)
const offset = ref(0)

const showExcerpt = computed(() => {
  if (!gem.value?.excerpt) return false
  return gem.value.excerpt.toLowerCase().slice(0, 40) !== gem.value.title.toLowerCase().slice(0, 40)
})

async function load() {
  if (!props.personal || props.noFeeds || (props.filteredOutCount && props.filteredOutCount > 0)) {
    gem.value = null
    return
  }
  try {
    const res = await $fetch<{ gem: DriftGem | null }>('/api/ekko/drift', { query: { offset: offset.value } })
    gem.value = res?.gem ?? null
  } catch {
    gem.value = null
  }
}

watch(() => [props.personal, props.noFeeds, props.filteredOutCount] as const, () => { void load() }, { immediate: true })

function another() {
  offset.value += 1
  void load()
}

function rest() {
  if (!gem.value) return
  const k = gem.value.key
  gem.value = null
  void $fetch('/api/ekko/feedback', { method: 'POST', body: { action: 'rest', itemKey: k, days: 90 } }).catch(() => {})
}

function trackOpen() {
  if (!gem.value) return
  void $fetch('/api/ekko/feedback', { method: 'POST', body: { action: 'open', itemKey: gem.value.key } }).catch(() => {})
}
</script>

<style scoped>
.caught-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  background: var(--bg-pill);
  border: 1px solid var(--rule-segment);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-primary);
}

.archive-whisper {
  margin-top: 10px;
  padding-top: 18px;
  border-top: 1px solid var(--rule-main);
  max-width: 360px;
  width: 100%;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.archive-whisper__meta {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
}

.archive-whisper__title {
  font-family: var(--font-reading);
  font-size: 15.5px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ink-primary);
  text-decoration: none;
  text-wrap: balance;
}
a.archive-whisper__title:hover { color: var(--accent, #d4f851); }

.archive-whisper__excerpt {
  margin: 0;
  font-family: var(--font-reading);
  font-size: 13.5px;
  font-weight: 300;
  line-height: 1.5;
  color: var(--ink-secondary);
  text-wrap: pretty;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.archive-whisper__actions {
  display: flex;
  gap: 14px;
  margin-top: 4px;
}

.archive-whisper__act {
  background: none;
  border: 0;
  padding: 2px 0;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
  text-decoration: none;
  cursor: pointer;
}
.archive-whisper__act:hover { color: var(--ink-primary); }
</style>
