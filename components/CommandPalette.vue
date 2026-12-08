<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex justify-center bg-black/70 px-4 backdrop-blur-sm"
      @click.self="close"
    >
      <div class="pal-box mt-[12dvh] flex h-fit max-h-[62dvh] w-full max-w-lg flex-col overflow-hidden">
        <div class="flex items-center gap-2.5 border-b border-rule px-4 py-3">
          <svg class="ico text-mute" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.2" y2="16.2" />
          </svg>
          <input
            ref="inputEl"
            v-model="q"
            type="text"
            placeholder="Search articles — type > for commands"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            class="w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-faint"
            @keydown="onInputKey"
          >
          <span class="kbd">ESC</span>
        </div>

        <div v-if="rows.length" class="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5">
          <button
            v-for="(row, i) in rows"
            :key="row.key"
            :ref="(el) => setRowEl(i, el)"
            type="button"
            class="pal-row block w-full px-4 py-2.5 text-left transition-colors"
            :class="{ 'pal-row--selected': i === selected }"
            @mousedown.prevent
            @mousemove="selected = i"
            @click="run(row)"
          >
            <template v-if="row.kind === 'command'">
              <div class="flex items-center justify-between gap-4">
                <span class="flex items-center gap-2 text-sm" :class="i === selected ? 'font-medium text-accent-ink' : 'text-ink'">
                  <span v-if="i === selected" class="lime-dot" />
                  <span>{{ row.label }}</span>
                </span>
                <span v-if="row.keys" class="kbd shrink-0">{{ row.keys }}</span>
              </div>
            </template>

            <template v-else-if="row.kind === 'highlight'">
              <MonoLabel :accent="i === selected" class="block min-w-0 truncate">{{ row.articleTitle }}</MonoLabel>
              <div class="mt-1 truncate font-reading text-sm">
                <mark class="hl">{{ row.label }}</mark>
              </div>
            </template>

            <template v-else>
              <div class="flex items-center justify-between gap-4">
                <MonoLabel :accent="i === selected" class="min-w-0 truncate">{{ row.feedTitle }}</MonoLabel>
                <MonoLabel class="shrink-0">{{ row.date }}</MonoLabel>
              </div>
              <div class="mt-0.5 truncate font-reading text-[15px] font-medium leading-snug text-ink">{{ row.label }}</div>
            </template>
          </button>
        </div>

        <p v-else-if="searching" class="px-4 py-4 text-sm text-mute">Searching…</p>
        <p v-else-if="mode === 'articles' && term.length >= 2 && settled" class="px-4 py-4 text-sm text-mute">
          Nothing matches “{{ term }}”.
        </p>
        <p v-else-if="mode === 'articles'" class="px-4 py-3 text-xs text-faint">
          Type at least 2 characters to search articles and highlights, or <span class="kbd">></span> for commands.
        </p>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { parsePaletteQuery, filterCommands } from '~/utils/palette'
import { formatRelativeDate } from '~/utils/formatDate'

interface SearchHit {
  id: number
  feedTitle: string
  title: string
  publishedAt: string | null
}

interface HighlightHit {
  id: number
  articleId: number
  articleTitle: string
  quote: string
}

type Row =
  | { kind: 'command'; key: string; label: string; keys?: string; action: () => void | Promise<void> }
  | { kind: 'article'; key: string; label: string; feedTitle: string; date: string; id: number }
  | { kind: 'highlight'; key: string; label: string; articleTitle: string; articleId: number }

const { open, initialQuery, openPalette: openSharedPalette, closePalette } = useCommandPalette()
const q = ref('')
const selected = ref(0)
const results = ref<SearchHit[]>([])
const hlResults = ref<HighlightHit[]>([])
const searching = ref(false)
const settled = ref(false)
const inputEl = ref<HTMLInputElement | null>(null)
const rowEls: (HTMLElement | null)[] = []

const { syncAll } = useFeeds()
const topicsApi = typeof useTopics === 'function' ? useTopics() : null
const { setViewMode } = useViewMode()
const { showSuccess, showError } = useToast()

const parsed = computed(() => parsePaletteQuery(q.value))
const mode = computed(() => parsed.value.mode)
const term = computed(() => parsed.value.term)

const baseCommands: { id: string; label: string; keys?: string; action: () => void | Promise<void> }[] = [
  { id: 'deck', label: 'Go to Deck', action: () => navigateTo('/') },
  { id: 'found', label: 'Go to Found', action: () => navigateTo('/found') },
  { id: 'shelf', label: 'Go to Shelf', action: () => navigateTo('/shelf') },
  { id: 'sources', label: 'Go to Sources', action: () => navigateTo('/sources') },
  { id: 'search', label: 'Go to Search', keys: '/', action: () => navigateTo('/search') },
  { id: 'highlights', label: 'Go to Highlights', action: () => navigateTo('/highlights') },
  { id: 'good-reads', label: 'Go to Good reads', action: () => navigateTo('/good-reads') },
  { id: 'taste', label: 'Go to Taste', action: () => navigateTo('/taste') },
  { id: 'discover', label: 'Go to Discover', action: () => navigateTo('/discover') },
  { id: 'view-deck', label: 'View as Deck', action: () => setViewMode('deck') },
  { id: 'view-grid', label: 'View as Grid', action: () => setViewMode('grid') },
  {
    id: 'sync',
    label: 'Sync all feeds',
    keys: 'Shift+R',
    action: async () => {
      try {
        await syncAll()
        showSuccess('Feeds synced')
      } catch {
        showError('Sync failed')
      }
    },
  },
]

const commands = computed(() => {
  const topicCmds = (topicsApi?.topics.value ?? [])
    .filter((t) => t.flowingCount > 0)
    .map((t) => ({
      id: `topic:${t.slug}`,
      label: `Topic: ${t.label}`,
      action: () => navigateTo(`/${encodeURIComponent(t.slug)}`),
    }))
  return [...baseCommands, ...topicCmds]
})

const rows = computed<Row[]>(() => {
  if (mode.value === 'commands') {
    return filterCommands(commands.value, term.value).map((c) => ({
      kind: 'command' as const,
      key: `cmd:${c.id}`,
      label: c.label,
      keys: c.keys,
      action: c.action,
    }))
  }
  const articles = results.value.slice(0, 8).map((r) => ({
    kind: 'article' as const,
    key: `art:${r.id}`,
    label: r.title,
    feedTitle: r.feedTitle,
    date: r.publishedAt ? formatRelativeDate(r.publishedAt) : '',
    id: r.id,
  }))
  const highlights = hlResults.value.map((h) => ({
    kind: 'highlight' as const,
    key: `hl:${h.id}`,
    label: h.quote,
    articleTitle: h.articleTitle,
    articleId: h.articleId,
  }))
  return [...articles, ...highlights]
})

watch(rows, () => {
  selected.value = 0
})

let debounce: ReturnType<typeof setTimeout> | null = null
let seq = 0

watch([mode, term], () => {
  if (debounce) clearTimeout(debounce)
  if (mode.value !== 'articles' || term.value.length < 2) {
    results.value = []
    hlResults.value = []
    searching.value = false
    settled.value = false
    return
  }
  debounce = setTimeout(runSearch, 250)
})

async function runSearch() {
  const mySeq = ++seq
  searching.value = true
  const [articleHits, highlightHits] = await Promise.all([
    $fetch<{ results: SearchHit[] }>('/api/search', { params: { q: term.value, limit: 8 } })
      .then((res) => res.results)
      .catch(() => [] as SearchHit[]),
    $fetch<{ highlights: HighlightHit[] }>('/api/highlights', { params: { q: term.value, limit: 5 } })
      .then((res) => res.highlights)
      .catch(() => [] as HighlightHit[]),
  ])
  if (mySeq !== seq) return
  results.value = articleHits
  hlResults.value = highlightHits
  settled.value = true
  searching.value = false
}

watch(open, (isOpen) => {
  if (isOpen) {
    q.value = initialQuery.value || ''
    results.value = []
    hlResults.value = []
    selected.value = 0
    settled.value = false
    nextTick(() => inputEl.value?.focus())
  } else {
    if (debounce) clearTimeout(debounce)
    seq++
  }
})

function close() {
  closePalette()
}

async function run(row: Row) {
  close()
  if (row.kind === 'article') await navigateTo(`/article/${row.id}`)
  else if (row.kind === 'highlight') await navigateTo(`/article/${row.articleId}`)
  else await row.action()
}

function setRowEl(i: number, el: unknown) {
  rowEls[i] = (el as HTMLElement | null) ?? null
}

function move(delta: number) {
  if (!rows.value.length) return
  selected.value = (selected.value + delta + rows.value.length) % rows.value.length
  rowEls[selected.value]?.scrollIntoView({ block: 'nearest' })
}

function onInputKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  else if (e.key === 'Enter') {
    e.preventDefault()
    const row = rows.value[selected.value]
    if (row) run(row)
  } else if (e.key === 'Escape') { e.preventDefault(); close() }
}

function onGlobalKey(e: KeyboardEvent) {
  const chord =
    (e.metaKey || e.ctrlKey) &&
    ((e.shiftKey && (e.key === 'p' || e.key === 'P')) ||
      (!e.shiftKey && e.key === 'k'))
  if (chord) {
    e.preventDefault()
    if (open.value) close()
    else openSharedPalette()
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKey))
onUnmounted(() => window.removeEventListener('keydown', onGlobalKey))
</script>

<style scoped>
.pal-box {
  background: var(--bg-pill);
  border: 1px solid var(--rule-segment);
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.7);
}
.pal-row {
  background: transparent;
}
.pal-row--selected {
  background: var(--bg-hover);
}
.pal-row:focus-visible {
  outline: 1px solid var(--accent-lime);
  outline-offset: -1px;
}
</style>
