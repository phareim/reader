<template>
  <div class="relative h-full w-full" style="touch-action: none;">
    <!--
      All visible cards render through this ONE branch, keyed by article id,
      so a card promoted from i=1 to i=0 keeps its component instance. The
      outer motion.div owns the drag MotionValues (x/y/rotate) for the top
      card only; the INNER motion.div owns the per-slot stack offset
      (scale/y/opacity). Keeping the two on separate elements is what makes
      promotion smooth — if the slot offset animated the outer y, promotion
      would hand that axis to the drag MotionValue (0) and the card would
      snap 12px instead of springing into place.
    -->
    <motion.div
      v-for="(article, i) in visibleCards"
      :key="article.id"
      class="absolute inset-0"
      :class="[
        i === 0 ? 'z-30' : i === 1 ? 'z-20' : 'z-10',
        { 'pointer-events-none': i !== 0 || busy },
      ]"
      :style="i === 0 ? { x, y, rotate } : undefined"
      :drag="i === 0 && !busy"
      drag-snap-to-origin
      :drag-elastic="0.9"
      :drag-momentum="false"
      :while-press="i === 0 ? { scale: 1.015 } : undefined"
      :aria-hidden="i !== 0 ? 'true' : undefined"
      @drag-start="onDragStart(i)"
      @drag="(e: PointerEvent, info: PanInfo) => onDrag(i, e, info)"
      @drag-end="(e: PointerEvent, info: PanInfo) => onDragEnd(i, e, info)"
      @click="onTap(i, article)"
    >
      <motion.div
        class="h-full"
        :initial="false"
        :animate="{ scale: 1 - i * 0.03, y: i * 12, opacity: 1 - i * 0.18 }"
        :transition="DECK.PROMOTE"
      >
        <ArticleCard :article="article" :priority="i === 0" class="h-full" />
      </motion.div>
    </motion.div>

    <!-- Pending-verb labels: the one accent, fading in toward commit -->
    <div v-if="dragging" class="pointer-events-none absolute inset-0 z-40">
      <div class="absolute left-4 top-1/2 -translate-y-1/2" :style="{ opacity: pending === 'left' ? pendingProgress : 0 }">
        <ActionLabel accent>Read</ActionLabel>
      </div>
      <div class="absolute right-4 top-1/2 -translate-y-1/2" :style="{ opacity: pending === 'right' ? pendingProgress : 0 }">
        <ActionLabel accent>Save</ActionLabel>
      </div>
      <div class="absolute left-1/2 top-4 -translate-x-1/2" :style="{ opacity: pending === 'up' ? pendingProgress : 0 }">
        <ActionLabel accent>Elevate</ActionLabel>
      </div>
      <div class="absolute bottom-4 left-1/2 -translate-x-1/2" :style="{ opacity: pending === 'down' ? pendingProgress : 0 }">
        <ActionLabel accent>Skip</ActionLabel>
      </div>
    </div>

    <!-- Empty -->
    <div v-if="deckIds.length === 0" class="absolute inset-0 z-0 flex items-center justify-center">
      <DeckEmptyState :no-feeds="noFeeds" :filtered-out-count="filteredOutCount" :personal="canElevate" @show-all="emit('showAll')" />
    </div>

    <UndoToast :visible="undoVisible" :label="undoLabel" @undo="performUndo" />
  </div>
</template>

<script setup lang="ts">
// ref/computed/watch imported explicitly (not relying on Nuxt auto-imports)
// so the component also resolves under Jest. Harmless under Nuxt.
import { ref, computed, watch, onUnmounted } from 'vue'
import { motion, useMotionValue, useTransform, animate } from 'motion-v'
import type { PanInfo } from 'motion-v'
import type { Article } from '~/types'
import {
  DECK,
  resolveDirection,
  deckExitDistance,
  advance,
  retreat,
  undo as undoDeck,
  type DeckDirection,
  type DeckHistoryEntry,
} from '~/utils/deck'
import { settleWithin } from '~/utils/settleWithin'
import { useUndoTimer } from '~/composables/useUndoTimer'

// Vue casts absent boolean props to false — canElevate must default TRUE
// or the verb dies everywhere the prop isn't threaded through.
const props = withDefaults(
  defineProps<{ articles: Article[]; canElevate?: boolean; noFeeds?: boolean; filteredOutCount?: number }>(),
  { canElevate: true, filteredOutCount: 0 }
)
const emit = defineEmits<{ count: [n: number]; showAll: [] }>()

const { saveArticle, unsaveArticle } = useSavedArticles()
const { markAsRead, markReadLocally, recordSkip, prefetchArticle, warmArticle } = useArticles()
const { elevate, unElevate } = useElevate()
const { showError } = useToast()
const { tick } = useHaptics()

/* ── Deck state ────────────────────────────────────────────────────── */
const deckIds = ref<string[]>([])
const history = ref<DeckHistoryEntry[]>([])

watch(
  () => props.articles,
  (articles) => {
    // Refill wholesale (initial load / feed sync). Preserves nothing — the
    // deck IS the unread stream, newest first.
    deckIds.value = articles.map((a) => String(a.id))
    history.value = []
  },
  { immediate: true },
)

// The parent header shows the live deck size (the prop is a static snapshot).
// No `deep`: the deck array is always replaced wholesale, never mutated.
watch(deckIds, (ids) => emit('count', ids.length), { immediate: true })

const byId = computed(() => new Map(props.articles.map((a) => [String(a.id), a])))
const visibleCards = computed(() =>
  deckIds.value.slice(0, 3).map((id) => byId.value.get(id)!).filter(Boolean),
)

// Warm the card directly behind the top one so its picture (and full body) is
// ready by the time it's promoted or opened. Follows the top as the deck moves;
// prefetchArticle is deduped + gated, so this is cheap to fire on every shift.
watch(
  () => deckIds.value[1],
  (nextId) => {
    if (nextId) prefetchArticle(Number(nextId))
  },
  { immediate: true },
)

// Warm the reader payload of the top card once it has settled there, so a
// tap opens the article without waiting on the network. The short dwell skips
// cards that are only flicked past.
const WARM_DWELL_MS = 800
let warmTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => deckIds.value[0],
  (topId) => {
    clearTimeout(warmTimer)
    if (topId) warmTimer = setTimeout(() => warmArticle(Number(topId)), WARM_DWELL_MS)
  },
  { immediate: true },
)
onUnmounted(() => clearTimeout(warmTimer))

/* ── Drag physics ──────────────────────────────────────────────────── */
const x = useMotionValue(0)
const y = useMotionValue(0)
const rotate = useTransform(x, [-300, 300], [-DECK.MAX_ROTATION, DECK.MAX_ROTATION])

const dragging = ref(false)
const pending = ref<DeckDirection | null>(null)
const pendingProgress = ref(0)
const busy = ref(false)
const movedFar = ref(false)

function onDragStart(i: number) {
  if (i !== 0) return
  dragging.value = true
}

function onDrag(i: number, _e: PointerEvent, info: PanInfo) {
  if (i !== 0) return
  const { x: dx, y: dy } = info.offset
  if (Math.abs(dx) > 8 || Math.abs(dy) > 8) movedFar.value = true
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absX >= absY * DECK.DOMINANCE_RATIO) {
    pending.value = dx < 0 ? 'left' : 'right'
    pendingProgress.value = Math.min(1, absX / DECK.DISTANCE_THRESHOLD)
  } else if (absY >= absX * DECK.DOMINANCE_RATIO) {
    pending.value = dy < 0 ? 'up' : 'down'
    pendingProgress.value = Math.min(1, absY / DECK.DISTANCE_THRESHOLD)
  } else {
    pending.value = null
    pendingProgress.value = 0
  }
}

async function onDragEnd(i: number, _e: PointerEvent, info: PanInfo) {
  if (i !== 0) return
  dragging.value = false
  pending.value = null
  const dir = resolveDirection(info.offset.x, info.offset.y, info.velocity.x, info.velocity.y)
  // Defer the tap-guard reset so the click event (which fires after dragEnd)
  // still sees movedFar=true and ignores the tap.
  setTimeout(() => { movedFar.value = false }, 0)
  if (dir) await commit(dir, { vx: info.velocity.x, vy: info.velocity.y })
  // else: dragSnapToOrigin springs the card home.
}

function onTap(i: number, article: Article) {
  if (i !== 0 || movedFar.value || busy.value) return
  navigateTo(`/article/${article.id}`)
}

/* ── Commits ───────────────────────────────────────────────────────── */

// Safety net for `busy`: motion-dom's JSAnimation never resolves `finished`
// when stopped (e.g. a pointer re-grab calling MotionValue.stop()), so a bare
// await on animate() could wedge `busy` forever. `settleWithin` races against a
// timeout and swallows rejections — commit's finally always restores the deck
// either way. Shared with the reader's swipe-away (utils/settleWithin.ts).

async function flingOff(dir: DeckDirection, vx = 0, vy = 0) {
  const w = typeof window === 'undefined' ? 800 : window.innerWidth
  const h = typeof window === 'undefined' ? 800 : window.innerHeight
  const gone = deckExitDistance(w, h, dir)
  const sign = dir === 'left' || dir === 'up' ? -1 : 1
  // Keep the spring's tail off-screen; include rotated corners in the
  // clearance instead of removing a tall card at just 1.02× viewport width.
  const target = sign * gone / 0.85
  const mv = dir === 'left' || dir === 'right' ? x : y
  const velocity = dir === 'left' || dir === 'right' ? vx : vy
  const anim = animate(mv, target, { ...DECK.FLING, velocity })
  // Resolve once the card has visually cleared the viewport — the spring's
  // mathematical settle happens entirely off-screen and would only delay the
  // next card's promotion. The animation must be stopped before returning:
  // the MotionValue is shared, so a still-running tail would drive the card
  // promoted into the top slot.
  await settleWithin(new Promise<void>((resolve) => {
    if (Math.abs(mv.get()) >= gone) return resolve()
    const unsub = mv.on('change', (v: number) => {
      if (Math.abs(v) >= gone) { unsub(); resolve() }
    })
    anim.then(() => { unsub(); resolve() }, () => { unsub(); resolve() })
  }))
  anim.stop()
}

function resetCard() {
  x.set(0)
  y.set(0)
}

async function springBack() {
  await settleWithin(Promise.all([
    animate(x, 0, DECK.SPRING),
    animate(y, 0, DECK.SPRING),
  ]))
}

async function commit(dir: DeckDirection, v: { vx: number; vy: number } = { vx: 0, vy: 0 }) {
  if (busy.value || dragging.value || deckIds.value.length === 0) return
  busy.value = true
  const topId = deckIds.value[0]
  // Fired synchronously inside the pointerup/keydown user gesture — the iOS
  // switch hack needs the activation, so it can't wait for the fling.
  tick()

  try {
    if (dir === 'up') {
      if (props.canElevate === false) {
        // Guest accounts have no SFL pipeline — keep the card, say why.
        showError('Elevate is not available on this account')
        await springBack()
        return
      }
      // Non-optimistic: hold the card up while SFL answers.
      await settleWithin(animate(y, -140, DECK.SPRING))
      let result
      try {
        result = await elevate(Number(topId))
      } catch {
        showError('Could not reach SFL — card kept')
        await springBack()
        return
      }
      await flingOff('up', 0, v.vy)
      resetCard()
      applyAdvance('up', topId, { ideaId: result.ideaId, ideaExisting: result.existing })
      // POST /api/articles/:id/elevate already sets is_read = 1 in D1; mirror locally only.
      markReadLocally?.(Number(topId), true)
      showUndo('Elevate')
    } else if (dir === 'left') {
      await flingOff('left', v.vx)
      resetCard()
      applyAdvance('left', topId)
      markAsRead(Number(topId), true).catch(() => showError('Mark-read failed'))
      recordSkip?.(Number(topId))
      showUndo('Read')
    } else if (dir === 'right') {
      await flingOff('right', v.vx)
      resetCard()
      applyAdvance('right', topId)
      saveArticle(Number(topId)).catch(() => showError('Save failed'))
      showUndo('Save')
    } else {
      await flingOff('down', 0, v.vy)
      resetCard()
      applyAdvance('down', topId)
      recordSkip?.(Number(topId))
    }
  } finally {
    resetCard() // idempotent safety net — the real reset happens pre-advance
    busy.value = false
  }
}

function applyAdvance(dir: DeckDirection, topId: string, extra?: Partial<DeckHistoryEntry>) {
  if (deckIds.value[0] !== topId) {
    // Belt and braces: the deck shifted under an in-flight commit.
    console.warn(`[CardStack] applyAdvance skipped: expected top ${topId}, found ${deckIds.value[0]}`)
    return
  }
  const { deck, entry } = advance(deckIds.value, dir)
  deckIds.value = deck
  if (entry) history.value = [...history.value, { ...entry, ...extra }]
}

/* ── Undo ──────────────────────────────────────────────────────────── */
const { undoVisible, undoLabel, showUndo, hideUndo } = useUndoTimer()

async function performUndo() {
  if (busy.value) return // an in-flight commit owns the deck — undo would corrupt it
  hideUndo()
  const result = undoDeck(deckIds.value, history.value)
  if (!result) return
  deckIds.value = result.deck
  history.value = result.history
  const { entry } = result
  const id = Number(entry.id)
  try {
    if (entry.action === 'left') await markAsRead(id, false)
    else if (entry.action === 'right') await unsaveArticle(id)
    else if (entry.action === 'up') {
      await unElevate(id, entry.ideaId, entry.ideaExisting)
      await markAsRead(id, false)
    }
  } catch {
    showError('Undo could not reach the server')
  }
}

/** Open the reader for the current top card (keyboard `o` / `e` / `Enter`). */
function openTop() {
  const id = deckIds.value[0]
  if (id && !busy.value) navigateTo(`/article/${id}`)
}

/** Bring the back card to the front (keyboard `k` — the inverse of skip). */
function retreatTop() {
  if (busy.value || dragging.value) return
  deckIds.value = retreat(deckIds.value)
}

defineExpose({ commit, undo: performUndo, openTop, retreat: retreatTop })
</script>
