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
      <MonoLabel dash class="topbar-title text-ink">Discover</MonoLabel>
      <span v-if="rows.length" class="topbar-meta">· {{ rows.length }} recommended</span>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <p class="mb-6 text-sm text-mute">Blogs your sources link to.</p>

      <p v-if="loading" class="py-10 text-sm text-mute">Loading…</p>
      <div v-else-if="rows.length === 0" class="juice-card px-6 py-12 text-center">
        <p class="font-reading text-base font-light text-mute">
          Nothing new yet — the crawl visits your sources' blogrolls a few times a day.
        </p>
        <ActionLabel class="mt-5" :disabled="refreshing" @click="lookNow">
          {{ refreshing ? 'Looking…' : 'Look now' }}
        </ActionLabel>
      </div>

      <TransitionGroup v-else tag="ul" name="disc" class="space-y-3">
        <li v-for="row in rows" :key="row.id" class="juice-card p-5 transition-colors hover:border-rule-strong">
          <div class="flex items-baseline justify-between gap-4">
            <a
              v-if="row.siteUrl || row.feedUrl"
              :href="row.siteUrl || row.feedUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="min-w-0 font-reading text-lg font-medium text-ink transition-colors hover:text-accent-ink focus-visible:outline focus-visible:outline-1"
            >{{ row.title }}</a>
            <span v-else class="min-w-0 font-reading text-lg font-medium text-ink">{{ row.title }}</span>
            <MonoLabel class="shrink-0">{{ row.siteHost }}</MonoLabel>
          </div>
          <p class="mt-1.5"><MonoLabel dash>{{ viaLine(row) }}</MonoLabel></p>
          <p v-if="row.description" class="description mt-2.5 font-reading text-sm font-light leading-relaxed text-mute">{{ row.description }}</p>
          <p v-if="quietNote(row)" class="mt-1.5 text-xs text-faint">{{ quietNote(row) }}</p>
          <div class="mt-4 flex items-center gap-4 border-t border-rule pt-3.5">
            <MonoLabel v-if="added[row.id]" dash accent>Added</MonoLabel>
            <ActionLabel v-else accent :disabled="busy[row.id]" @click="add(row)">
              {{ busy[row.id] ? 'Adding…' : 'Add' }}
            </ActionLabel>
            <button v-if="!added[row.id]" type="button" class="disc-dismiss mono-button" @click="dismiss(row)">Dismiss</button>
          </div>
        </li>
      </TransitionGroup>
    </div>
  </main>
</template>

<script setup lang="ts">
import { formatDistance } from 'date-fns'
import { QUIET_DAYS } from '~/utils/feedHealth'

interface DiscoverRow {
  id: number
  title: string
  siteUrl: string | null
  siteHost: string
  feedUrl: string
  description: string | null
  newestArticleAt: string | null
  viaCount: number
  viaTitles: string[]
}

const { showSuccess, showError } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const rows = ref<DiscoverRow[]>([])
const loading = ref(true)
const refreshing = ref(false)
const busy = ref<Record<number, boolean>>({})
const added = ref<Record<number, boolean>>({})

function viaLine(row: DiscoverRow): string {
  const names = row.viaTitles.slice(0, 3).join(', ')
  const more = row.viaTitles.length > 3 ? '…' : ''
  return `via ${row.viaCount} ${row.viaCount === 1 ? 'source' : 'sources'} — ${names}${more}`
}

function quietNote(row: DiscoverRow): string | null {
  if (!row.newestArticleAt) return null
  const newest = new Date(row.newestArticleAt)
  const ageDays = (Date.now() - newest.getTime()) / 86_400_000
  if (!Number.isFinite(ageDays) || ageDays <= QUIET_DAYS) return null
  return `quiet — last article ${formatDistance(newest, new Date(), { addSuffix: true })}`
}

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ candidates: DiscoverRow[] }>('/api/discover')
    rows.value = res.candidates
  } catch {
    showError('Could not load recommendations')
  } finally {
    loading.value = false
  }
}

async function add(row: DiscoverRow) {
  if (busy.value[row.id]) return
  busy.value = { ...busy.value, [row.id]: true }
  try {
    const res = await $fetch<{ feed: { title: string }; articlesAdded: number }>(
      `/api/discover/${row.id}/subscribe`,
      { method: 'POST' },
    )
    added.value = { ...added.value, [row.id]: true }
    showSuccess(`Added ${res.feed.title}${res.articlesAdded ? ` — ${res.articlesAdded} articles` : ''}`)
  } catch {
    showError('Could not add — the feed did not respond')
  } finally {
    busy.value = { ...busy.value, [row.id]: false }
  }
}

async function dismiss(row: DiscoverRow) {
  const index = rows.value.findIndex((r) => r.id === row.id)
  if (index === -1) return
  rows.value = rows.value.filter((r) => r.id !== row.id)
  try {
    await $fetch(`/api/discover/${row.id}/dismiss`, { method: 'POST' })
  } catch {
    const restored = [...rows.value]
    restored.splice(index, 0, row)
    rows.value = restored
    showError('Could not dismiss')
  }
}

async function lookNow() {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await $fetch('/api/discover/refresh', { method: 'POST' })
    await load()
  } catch {
    showError('Could not reach the crawler')
  } finally {
    refreshing.value = false
  }
}

onMounted(() => load())
</script>

<style scoped>
.description {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.disc-leave-active { transition: opacity 0.15s ease; }
.disc-leave-to { opacity: 0; }
</style>
