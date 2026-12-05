<template>
  <header class="topbar">
    <div class="topbar-left">
      <button class="mobile-menu-btn" type="button" aria-label="Toggle navigation" @click="toggleSidebar">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </button>
      <MonoLabel dash class="topbar-title text-ink">Highlights</MonoLabel>
      <span class="topbar-meta">· {{ headerCount }}</span>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <!-- Hashtag filter chips -->
      <div v-if="allTags.length" class="mb-6 flex flex-wrap gap-2">
        <button
          v-for="t in allTags"
          :key="t"
          type="button"
          class="tag-chip juice-chip"
          :class="{ 'tag-chip-active active': t === activeTag }"
          @click="toggleTag(t)"
        >#{{ t }}</button>
      </div>

      <p v-if="loading" class="py-10 text-sm text-mute">Loading…</p>
      <div v-else-if="highlights.length === 0" class="juice-card px-6 py-12 text-center">
        <p class="font-reading text-base font-light text-mute">
          Nothing marked yet — select a passage in the reader and press <span class="kbd">h</span>.
        </p>
      </div>
      <p v-else-if="filtered.length === 0" class="py-8 text-sm text-mute">
        No marks tagged #{{ activeTag }}.
      </p>

      <ul v-else class="space-y-4">
        <li v-for="hl in filtered" :key="hl.id" class="juice-card p-5 transition-colors hover:border-rule-strong">
          <p class="font-reading text-[17px] font-light leading-[1.68] text-ink">
            <span class="quote-wash">{{ hl.quote }}</span>
          </p>

          <aside v-if="hl.note" class="note-card mt-3.5 mb-0">
            <span class="note-text" v-html="renderNoteHtml(hl.note)" />
          </aside>

          <div class="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-rule pt-3">
            <NuxtLink
              :to="`/article/${hl.articleId}`"
              class="min-w-0 truncate transition-colors hover:text-accent-ink focus-visible:outline focus-visible:outline-1"
            ><MonoLabel dash>{{ hl.articleTitle }}</MonoLabel></NuxtLink>
            <div class="flex items-center gap-3.5">
              <MonoLabel v-if="hl.sflIdeaId" accent>In SFL</MonoLabel>
              <MonoLabel>{{ hl.createdAt ? formatRelativeDate(hl.createdAt) : '' }}</MonoLabel>
              <button type="button" class="hl-remove mono-button mono-button--danger" @click="remove(hl.id)">Remove</button>
            </div>
          </div>
        </li>
      </ul>
    </div>
  </main>
</template>

<script setup lang="ts">
import { extractHashtags, renderNoteHtml } from '~/utils/hashtags'
import { formatRelativeDate } from '~/utils/formatDate'

interface HighlightRow {
  id: number
  articleId: number
  articleTitle: string
  articleUrl: string | null
  feedTitle: string
  sflIdeaId: string | null
  quote: string
  note: string | null
  createdAt: string | null
}

const { deleteHighlight } = useHighlights()
const { showSuccess, showError } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const highlights = ref<HighlightRow[]>([])
const loading = ref(true)
const activeTag = ref<string | null>(null)

const allTags = computed(() => {
  const tags = new Set<string>()
  for (const hl of highlights.value) {
    for (const t of extractHashtags(hl.note || '')) tags.add(t)
  }
  return Array.from(tags).sort()
})

const filtered = computed(() => {
  if (!activeTag.value) return highlights.value
  return highlights.value.filter((hl) =>
    extractHashtags(hl.note || '').includes(activeTag.value!),
  )
})

const headerCount = computed(() =>
  activeTag.value
    ? `${filtered.value.length} · #${activeTag.value}`
    : `${highlights.value.length} marked`,
)

function toggleTag(t: string) {
  activeTag.value = activeTag.value === t ? null : t
}

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ highlights: HighlightRow[] }>('/api/highlights')
    highlights.value = res.highlights
  } catch {
    showError('Could not load highlights')
  } finally {
    loading.value = false
  }
}

async function remove(id: number) {
  try {
    await deleteHighlight(id)
    highlights.value = highlights.value.filter((hl) => hl.id !== id)
    showSuccess('Highlight removed')
  } catch {
    showError('Could not remove')
  }
}

onMounted(() => load())
</script>

<style scoped>
.quote-wash {
  background-color: var(--highlight);
  border-bottom: 1px solid var(--highlight-border);
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  padding: 1px 3px;
}
</style>
