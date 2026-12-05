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
      <MonoLabel dash class="topbar-title text-ink">Shelf</MonoLabel>
      <span class="topbar-meta">· {{ articles.length }} saved</span>
    </div>
    <div class="topbar-actions">
      <NuxtLink to="/search" aria-label="Search" class="action-btn icon-only mobile-only-action" title="Search">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="20" y1="20" x2="16.2" y2="16.2" />
        </svg>
      </NuxtLink>
      <NuxtLink to="/highlights" aria-label="Highlights" class="action-btn icon-only mobile-only-action" title="Highlights">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      </NuxtLink>
      <NuxtLink to="/good-reads" aria-label="Good reads" class="action-btn icon-only mobile-only-action" title="Good reads">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8l-5.8 3 1.1-6.4L2.6 9.8l6.5-.9z" />
        </svg>
      </NuxtLink>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <!-- Continue reading: unread articles with a saved scroll position -->
      <section v-if="inProgress.length" class="mb-8">
        <div class="mb-3 flex items-center justify-between">
          <MonoLabel dash>Continue reading</MonoLabel>
          <MonoLabel>{{ inProgress.length }} in progress</MonoLabel>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <NuxtLink
            v-for="a in inProgress"
            :key="a.id"
            :to="`/article/${a.id}`"
            class="juice-card block p-4 transition-colors hover:border-rule-strong hover:bg-paper-sunk"
          >
            <div class="flex items-center justify-between gap-3">
              <MonoLabel class="min-w-0 truncate">
                <FeedFavicon :src="a.feedFavicon" :size="12" />
                <span class="truncate">{{ a.feedTitle }}</span>
              </MonoLabel>
              <MonoLabel accent>{{ Math.round((a.readProgress || 0) * 100) }}%</MonoLabel>
            </div>
            <h2 class="mt-2 line-clamp-2 font-reading text-base font-medium leading-snug text-ink">{{ a.title }}</h2>
            <div class="mt-3 h-[2px] w-full overflow-hidden rounded-full bg-rule" aria-hidden="true">
              <div class="h-full bg-accent-ink" :style="{ width: `${Math.round((a.readProgress || 0) * 100)}%` }" />
            </div>
          </NuxtLink>
        </div>
      </section>

      <!-- Flat tag filter chips (derived from saved articles' tags) -->
      <div v-if="allTags.length" class="mb-6 flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="juice-chip"
          :class="{ active: activeTag === null }"
          @click="activeTag = null"
        >All</button>
        <button
          v-for="t in allTags"
          :key="t"
          type="button"
          class="juice-chip"
          :class="{ active: activeTag === t }"
          @click="activeTag = activeTag === t ? null : t"
        >{{ t }}</button>
      </div>

      <p v-if="loading" class="py-10 text-sm text-mute">Loading…</p>
      <div v-else-if="articles.length === 0" class="juice-card px-6 py-12 text-center">
        <p class="font-reading text-base font-light text-mute">
          Nothing on the shelf yet — swipe a card right when something touches you.
        </p>
      </div>
      <p v-else-if="filteredArticles.length === 0" class="py-8 text-sm text-mute">
        Nothing saved under {{ activeTag }}.
      </p>

      <TransitionGroup v-else tag="ul" name="shelf-rows" class="space-y-3" style="overflow-x: clip;">
        <li v-for="a in filteredArticles" :key="a.id" class="juice-card overflow-hidden transition-colors hover:border-rule-strong">
          <motion.div
            class="relative px-5 py-4"
            style="touch-action: pan-y;"
            :style="{ x: xFor(a.id) }"
            :drag="exiting.has(a.id) ? false : 'x'"
            :drag-elastic="0.9"
            :drag-momentum="false"
            @pointerdown="onPointerDown(a)"
            @drag-start="onDragStart(a)"
            @drag="(e: PointerEvent, info: PanInfo) => onDrag(a, info)"
            @drag-end="(e: PointerEvent, info: PanInfo) => onDragEnd(a, info)"
            @click.capture="onRowClick"
          >
            <NuxtLink :to="`/article/${a.id}`" class="block">
              <div class="flex items-center justify-between gap-4">
                <MonoLabel dash class="min-w-0 truncate text-ink">
                  <FeedFavicon :src="a.feedFavicon" :size="12" />
                  <span class="truncate">{{ a.feedTitle }}</span>
                </MonoLabel>
                <div class="flex shrink-0 items-center gap-2 text-xs text-mute">
                  <span v-if="minutesFor(a)">{{ minutesFor(a) }} min</span>
                  <span v-if="minutesFor(a) && a.publishedAt" class="text-faint">·</span>
                  <span>{{ a.publishedAt ? formatRelativeDate(a.publishedAt) : '' }}</span>
                </div>
              </div>
              <h2 class="mt-2 font-reading text-[19px] font-medium leading-snug tracking-[-0.015em] text-ink">{{ a.title }}</h2>
              <p v-if="excerpt(a.content || a.summary, 150)" class="mt-1.5 font-reading text-sm font-light leading-relaxed text-mute">
                {{ excerpt(a.content || a.summary, 150) }}
              </p>
            </NuxtLink>

            <div class="mt-3.5 flex items-center justify-between gap-3 border-t border-rule pt-3">
              <div class="flex flex-wrap gap-1.5">
                <span
                  v-for="t in a.tags || []"
                  :key="t"
                  class="rounded bg-paper-pill px-2 py-0.5 text-[11px] font-medium text-mute"
                >{{ t }}</span>
              </div>
              <button
                type="button"
                class="mono-button mono-button--danger"
                @click="remove(a.id)"
              >Remove</button>
            </div>

            <div
              v-if="dragId === a.id && pending"
              class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/50"
              :style="{ opacity: pendingProgress }"
            >
              <ActionLabel accent>Read</ActionLabel>
            </div>
          </motion.div>
        </li>
      </TransitionGroup>

      <UndoToast :visible="undoVisible" label="Read" @undo="performUndo" />
    </div>
  </main>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { motion, motionValue, animate } from 'motion-v'
import type { MotionValue, PanInfo } from 'motion-v'
import type { Article } from '~/types'
import { excerpt } from '~/utils/cardData'
import { formatRelativeDate } from '~/utils/formatDate'
import { GRID, resolveGridDirection } from '~/utils/grid'
import { DECK } from '~/utils/deck'
import { settleWithin } from '~/utils/settleWithin'
import { readingMinutes } from '~/utils/routes'
import { useUndoTimer } from '~/composables/useUndoTimer'

const { saveArticle, unsaveArticle } = useSavedArticles()
const { markAsRead } = useArticles()
const { showError, showSuccess } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const articles = ref<Article[]>([])
const inProgress = ref<Article[]>([])
const loading = ref(true)
const activeTag = ref<string | null>(null)

const allTags = computed(() => {
  const tags = new Set<string>()
  for (const a of articles.value) {
    for (const t of a.tags || []) tags.add(t)
  }
  return Array.from(tags).sort()
})

const filteredArticles = computed(() => {
  if (!activeTag.value) return articles.value
  return articles.value.filter((a) => (a.tags || []).includes(activeTag.value!))
})

function minutesFor(a: Article) {
  return readingMinutes(a.content || a.summary)
}

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ articles: Article[] }>('/api/saved-articles')
    articles.value = res.articles
  } catch {
    showError('Could not load the shelf')
  } finally {
    loading.value = false
  }
}

async function loadInProgress() {
  try {
    const res = await $fetch<{ articles: Article[] }>('/api/articles', {
      params: { inProgress: 'true', limit: 8 },
    })
    inProgress.value = res.articles
  } catch {
    inProgress.value = []
  }
}

async function remove(id: number) {
  try {
    await unsaveArticle(id)
    articles.value = articles.value.filter((a) => a.id !== id)
    showSuccess('Removed from shelf')
  } catch {
    showError('Could not remove')
  }
}

const xMap = new Map<number, MotionValue<number>>()
function xFor(id: number): MotionValue<number> {
  let v = xMap.get(id)
  if (!v) {
    v = motionValue(0)
    xMap.set(id, v)
  }
  return v
}

const dragId = ref<number | null>(null)
const pending = ref(false)
const pendingProgress = ref(0)
const exiting = ref<Set<number>>(new Set())
const movedFar = ref(false)

function onPointerDown(article: Article) {
  if (exiting.value.has(article.id)) return
  dragId.value = article.id
  movedFar.value = false
}

function onDragStart(article: Article) {
  if (dragId.value !== article.id) return
  pending.value = false
  pendingProgress.value = 0
}

function onDrag(article: Article, info: PanInfo) {
  if (dragId.value !== article.id) return
  const dx = info.offset.x
  const dy = info.offset.y
  if (Math.abs(dx) > 8) movedFar.value = true
  if (dx < -4 && Math.abs(dx) >= Math.abs(dy) * GRID.DOMINANCE_RATIO) {
    pending.value = true
    pendingProgress.value = Math.min(1, Math.abs(dx) / GRID.DISTANCE_THRESHOLD)
  } else {
    pending.value = false
    pendingProgress.value = 0
  }
}

async function onDragEnd(article: Article, info: PanInfo) {
  if (dragId.value !== article.id) return
  pending.value = false
  pendingProgress.value = 0
  setTimeout(() => { movedFar.value = false }, 0)
  const dir = resolveGridDirection(info.offset.x, info.offset.y, info.velocity.x)
  if (dir === 'left') {
    await commitRow(article, info.velocity.x)
  } else {
    if (dragId.value === article.id) dragId.value = null
    await settleWithin(animate(xFor(article.id), 0, DECK.SPRING))
  }
}

function onRowClick(e: Event) {
  if (movedFar.value) {
    e.preventDefault()
    e.stopPropagation()
  }
}

async function commitRow(article: Article, vx = 0) {
  if (exiting.value.has(article.id)) return
  exiting.value = new Set(exiting.value).add(article.id)
  if (dragId.value === article.id) dragId.value = null
  try {
    const w = typeof window === 'undefined' ? 800 : window.innerWidth
    await settleWithin(animate(xFor(article.id), -w, { ...GRID.FLING, velocity: vx }))
    const index = articles.value.findIndex((x) => x.id === article.id)
    if (index === -1) return
    articles.value = articles.value.filter((x) => x.id !== article.id)
    if (!article.isRead) markAsRead(article.id, true).catch(() => showError('Mark-read failed'))
    unsaveArticle(article.id).catch(() => showError('Could not take it off the shelf'))
    history.value = [...history.value, { article, index, wasRead: Boolean(article.isRead) }]
    showUndo('Read')
  } finally {
    xMap.delete(article.id)
    const next = new Set(exiting.value)
    next.delete(article.id)
    exiting.value = next
  }
}

const history = ref<Array<{ article: Article; index: number; wasRead: boolean }>>([])
const { undoVisible, showUndo, hideUndo } = useUndoTimer()

async function performUndo() {
  hideUndo()
  const entry = history.value[history.value.length - 1]
  if (!entry) return
  history.value = history.value.slice(0, -1)
  const arr = [...articles.value]
  arr.splice(Math.min(entry.index, arr.length), 0, entry.article)
  articles.value = arr
  try {
    await saveArticle(entry.article.id)
    if (!entry.wasRead) await markAsRead(entry.article.id, false)
  } catch {
    showError('Undo could not reach the server')
  }
}

onMounted(() => {
  load()
  loadInProgress()
})

defineExpose({ commitRow, performUndo })
</script>

<style scoped>
.shelf-rows-move {
  transition: transform 0.25s ease;
}
</style>
