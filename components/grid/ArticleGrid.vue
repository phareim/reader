<template>
  <div class="relative h-full w-full">
    <div ref="scroller" class="h-full w-full overflow-x-hidden overflow-y-auto overscroll-contain">
      <div class="mx-auto h-full max-w-5xl px-4 py-5 sm:px-7">
        <!-- Spacious responsive Juice grid: 1-col phone, 2-col tablet, 3-col wide desktop -->
        <div class="grid grid-cols-1 gap-3.5 pb-6 md:grid-cols-2 xl:grid-cols-3">
          <motion.div
            v-for="article in slotArticles"
            :key="article.id"
            class="relative"
            :class="dragId === article.id || exiting.has(article.id) ? 'z-20' : undefined"
            style="touch-action: pan-y;"
            :style="{ x: xFor(article.id) }"
            :drag="exiting.has(article.id) ? false : 'x'"
            :drag-elastic="0.9"
            :drag-momentum="false"
            @pointerdown="onPointerDown(article)"
            @drag-start="onDragStart(article)"
            @drag="(e: PointerEvent, info: PanInfo) => onDrag(article, info)"
            @drag-end="(e: PointerEvent, info: PanInfo) => onDragEnd(article, info)"
            @click="onTap(article)"
          >
            <MiniCard :article="article" class="h-full" />
            <div
              v-if="dragId === article.id && pending"
              class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[16px] bg-black/45"
              :style="{ opacity: pendingProgress }"
            >
              <ActionLabel accent>{{ pending === 'left' ? 'Read' : 'Save' }}</ActionLabel>
            </div>
          </motion.div>
        </div>

        <div v-if="hasMore" ref="sentinel" class="h-px" aria-hidden="true" />
        <div v-if="loadingMore" class="py-4 text-center">
          <MonoLabel dash>Loading&hellip;</MonoLabel>
        </div>

        <div v-if="slotArticles.length" class="flex justify-center pb-10 pt-2">
          <ActionLabel :disabled="markingAll" @click="emit('markAllRead')">
            {{ markingAll ? 'Marking…' : 'Mark all read' }}
          </ActionLabel>
        </div>

        <div v-if="slotArticles.length === 0" class="flex h-full items-center justify-center">
          <DeckEmptyState :filtered-out-count="filteredOutCount" @show-all="emit('showAll')" />
        </div>
      </div>
    </div>

    <UndoToast :visible="undoVisible" :label="undoLabel" @undo="performUndo" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, onUnmounted } from 'vue'
import { motion, motionValue, animate } from 'motion-v'
import type { MotionValue, PanInfo } from 'motion-v'
import type { Article } from '~/types'
import { GRID, resolveGridDirection, syncSlots, backfillSlot, restoreSlot, type GridDirection } from '~/utils/grid'
import { DECK } from '~/utils/deck'
import { settleWithin } from '~/utils/settleWithin'
import { useUndoTimer } from '~/composables/useUndoTimer'

const props = defineProps<{
  articles: Article[]
  hasMore: boolean
  loadingMore: boolean
  markingAll?: boolean
  filteredOutCount?: number
}>()
const emit = defineEmits<{ loadMore: []; markAllRead: []; showAll: [] }>()

const { saveArticle, unsaveArticle } = useSavedArticles()
const { markAsRead, recordSkip } = useArticles()
const { showError } = useToast()

const slotIds = ref<number[]>(props.articles.map((a) => a.id))
watch(() => props.articles, (pool) => {
  slotIds.value = syncSlots(slotIds.value, pool.map((a) => a.id))
})
const slotArticles = computed(() => {
  const byId = new Map(props.articles.map((a) => [a.id, a]))
  return slotIds.value.map((id) => byId.get(id)).filter((a): a is Article => !!a)
})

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
const pending = ref<GridDirection | null>(null)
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
  pending.value = null
  pendingProgress.value = 0
}

function onDrag(article: Article, info: PanInfo) {
  if (dragId.value !== article.id) return
  const dx = info.offset.x
  const dy = info.offset.y
  if (Math.abs(dx) > 8) movedFar.value = true
  if (Math.abs(dx) > 4 && Math.abs(dx) >= Math.abs(dy) * GRID.DOMINANCE_RATIO) {
    pending.value = dx < 0 ? 'left' : 'right'
    pendingProgress.value = Math.min(1, Math.abs(dx) / GRID.DISTANCE_THRESHOLD)
  } else {
    pending.value = null
    pendingProgress.value = 0
  }
}

async function onDragEnd(article: Article, info: PanInfo) {
  if (dragId.value !== article.id) return
  pending.value = null
  pendingProgress.value = 0
  setTimeout(() => { movedFar.value = false }, 0)
  const dir = resolveGridDirection(info.offset.x, info.offset.y, info.velocity.x)
  if (dir) {
    await commitCard(article.id, dir, info.velocity.x)
  } else {
    if (dragId.value === article.id) dragId.value = null
    await settleWithin(animate(xFor(article.id), 0, DECK.SPRING))
  }
}

function onTap(article: Article) {
  if (movedFar.value || exiting.value.has(article.id)) return
  navigateTo(`/article/${article.id}`)
}

async function commitCard(id: number, dir: GridDirection, vx = 0) {
  if (exiting.value.has(id)) return
  exiting.value = new Set(exiting.value).add(id)
  if (dragId.value === id) dragId.value = null
  try {
    const w = typeof window === 'undefined' ? 800 : window.innerWidth
    await settleWithin(animate(xFor(id), dir === 'left' ? -w : w, { ...GRID.FLING, velocity: vx }))
    const slotIndex = slotIds.value.indexOf(id)
    const { slots, movedId } = backfillSlot(slotIds.value, id)
    slotIds.value = slots
    if (dir === 'left') {
      markAsRead(id, true).catch(() => showError('Mark-read failed'))
      recordSkip?.(id)
      showUndo('Read')
    } else {
      saveArticle(id).catch(() => showError('Save failed'))
      showUndo('Save')
    }
    history.value = [...history.value, { id, action: dir, slotIndex, movedId }]
  } finally {
    xMap.delete(id)
    const next = new Set(exiting.value)
    next.delete(id)
    exiting.value = next
  }
}

const history = ref<Array<{ id: number; action: GridDirection; slotIndex: number; movedId: number | null }>>([])
const { undoVisible, undoLabel, showUndo, hideUndo } = useUndoTimer()

async function performUndo() {
  hideUndo()
  const entry = history.value[history.value.length - 1]
  if (!entry) return
  history.value = history.value.slice(0, -1)
  slotIds.value = restoreSlot(slotIds.value, entry.id, entry.slotIndex, entry.movedId)
  try {
    if (entry.action === 'left') await markAsRead(entry.id, false)
    else await unsaveArticle(entry.id)
  } catch {
    showError('Undo could not reach the server')
  }
}

const scroller = ref<HTMLElement | null>(null)
const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

watch(sentinel, (el) => {
  observer?.disconnect()
  observer = null
  if (!el || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) emit('loadMore')
    },
    { root: scroller.value, rootMargin: GRID.SENTINEL_MARGIN },
  )
  observer.observe(el)
}, { flush: 'post' })

watch(() => props.loadingMore, (now, was) => {
  if (was && !now && observer && sentinel.value) {
    observer.unobserve(sentinel.value)
    observer.observe(sentinel.value)
  }
})

onUnmounted(() => {
  observer?.disconnect()
})

defineExpose({ undo: performUndo, commitCard })
</script>
