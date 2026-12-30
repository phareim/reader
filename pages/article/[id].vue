<template>
  <ReaderTopbar
    :unread-count="deckUnread"
    :read-aloud="readAloud"
    :voices="voices"
    :studio3-live="studio3Live"
    :loading-voices="loadingVoices"
    :active-voice="activeVoice"
    :selected-voice-id="selectedVoiceId"
    :saved="saved"
    :personal="personal"
    :elevating="elevating"
    :original-url="article?.url"
    :scroll-percent="scrollPercent"
    @back="goBack"
    @listen="toggleReadAloud"
    @open-voice-picker="ensureVoices()"
    @pick-voice="switchVoice"
    @stop-listen="stopReadAloud"
    @rsvp="openRsvp"
    @toggle-save="toggleSaveAction"
    @elevate="elevateAction"
  />

  <main class="reading-scroll" :class="{ 'has-listen-bar': readAloud !== 'idle' }">
    <article v-if="article" class="article-shell">
      <header class="article-header">
        <div class="article-meta">
          <span class="meta-source">
            <span class="lime-dot" />
            <FeedFavicon v-if="article.feedFavicon" :src="article.feedFavicon" :size="14" />
            <span>{{ article.feedTitle }}</span>
          </span>
          <template v-if="article.author">
            <span class="meta-dot">·</span>
            <span>{{ article.author }}</span>
          </template>
          <template v-if="relativeDate">
            <span class="meta-dot">·</span>
            <span>{{ relativeDate }}</span>
          </template>
          <template v-if="minutes">
            <span class="meta-dot">·</span>
            <span>{{ minutes }} min read</span>
          </template>
        </div>

        <h1 class="article-title">{{ article.title }}</h1>

        <div v-if="readerReasons.length || article.alsoIn?.length" class="mt-4 flex flex-wrap items-center gap-2">
          <NuxtLink
            v-for="reason in readerReasons"
            :key="reason.code + reason.label"
            to="/taste"
            class="taste-pill"
            :class="{ 'taste-pill--strong': reason.impact >= 0.35 }"
            :title="reason.detail || reason.label"
          >
            <span v-if="reason.impact >= 0.35" class="taste-pill-dot" aria-hidden="true" />
            <span>{{ reason.label }}</span>
          </NuxtLink>
          <span v-if="article.tasteScore != null" class="text-[11.5px] text-mute tabular-nums">
            Taste {{ Math.round(article.tasteScore) }}
          </span>
        </div>

        <div v-if="article.alsoIn?.length" class="also-in-strip mt-3">
          <span class="text-xs text-mute">Also surfaced in</span>
          <span v-for="(alt, idx) in article.alsoIn" :key="`${alt.feedId}-${alt.articleId}-${idx}`" class="also-in-item">
            <a
              v-if="alt.url"
              :href="alt.url"
              target="_blank"
              rel="noopener noreferrer"
              class="text-xs text-ink transition-colors hover:text-accent-ink"
            >{{ alt.feedTitle }}</a>
            <span v-else class="text-xs text-ink">{{ alt.feedTitle }}</span>
          </span>
        </div>
      </header>

      <YouTubePlayer
        v-if="youtubeVideoId"
        :video-id="youtubeVideoId"
        :title="article.title"
        :poster-url="article.imageUrl"
        :watch-url="article.url"
      />

      <figure v-else-if="leadImage" class="lead-figure">
        <img
          :src="proxiedImage(leadImage, IMAGE_WIDTH.full)!"
          alt=""
          decoding="async"
          fetchpriority="high"
          referrerpolicy="no-referrer"
          @error="leadImageFailed = true"
        >
      </figure>

      <p v-if="fetchingFullText" class="mb-6 text-sm text-mute">Fetching the full article…</p>

      <div class="prose-reading-wrap">
        <div
          v-if="readAloud !== 'idle' && activeHighlightRect"
          class="tts-reading-rail"
          :class="{
            'is-paused': readAloud === 'paused',
            'is-busy': readAloud === 'preparing' || readAloud === 'buffering',
          }"
          :style="{
            transform: `translateY(${activeHighlightRect.top}px)`,
            height: `${activeHighlightRect.height}px`,
            '--voice-accent': activeVoice?.accentColor || '#d4f851',
          }"
          aria-hidden="true"
        />
        <div
          ref="articleEl"
          class="prose"
          :class="{ 'prose-tldr': article.author === 'TLDR' || article.url?.startsWith('https://a.tldrnewsletter.com/') }"
          v-html="sanitizedContent"
          @click="onBodyClick"
        />
      </div>

      <!-- Inline reader notes for highlights on this article -->
      <section v-if="notedHighlights.length" class="mt-8 space-y-2.5" aria-label="Reader highlight notes">
        <aside
          v-for="hl in notedHighlights"
          :key="hl.id"
          class="note-card cursor-pointer transition-colors hover:border-rule-strong"
          @click="openHighlightNote(hl, $event)"
        >
          <span class="note-text" v-html="renderNoteHtml(hl.note)" />
          <span class="note-meta">Note · {{ hl.createdAt ? formatRelativeDate(hl.createdAt) : 'Saved' }}</span>
        </aside>
      </section>

      <ReaderEchoes
        v-if="personal"
        :article-id="article.id"
        :title="article.title"
        :url="article.url"
        :text="article.content || article.summary || ''"
        :personal="personal"
      />

      <ReaderEndFlow
        :marking-read="markingRead"
        :saved="saved"
        :good-read="goodRead"
        :article-url="article.url"
        :next-article="nextArticle"
        @mark-read="markReadAndReturn"
        @toggle-save="toggleSaveAction"
        @toggle-good-read="toggleGoodReadAction"
        @share="shareTo"
      />
    </article>

    <div v-else-if="error" class="article-shell pt-12 text-center">
      <p class="text-sm text-mute">{{ error }}</p>
      <button type="button" class="btn-subtle mt-4" @click="goBack">Back to Deck</button>
    </div>

    <div v-else class="article-shell pt-12">
      <p class="text-sm text-mute">Loading…</p>
    </div>
  </main>

  <!-- Floating highlight pill while a passage is selected -->
  <div
    v-if="pill"
    class="fixed z-40 -translate-x-1/2"
    :class="pill.side === 'below' ? 'pt-2' : undefined"
    :style="pill.side === 'bottom'
      ? { left: '50%', bottom: `calc(env(safe-area-inset-bottom) + ${readAloud === 'idle' ? '1.5rem' : '9.5rem'})` }
      : { left: pill.x + 'px', top: pill.y + 'px' }"
    @mousedown.prevent
  >
    <button type="button" class="btn-primary shadow-xl" @click="startHighlight">Highlight</button>
  </div>

  <HighlightNoteOverlay
    v-if="noteOverlay"
    :quote="noteOverlay.quote"
    :saving="savingNote"
    @save="saveHighlight"
    @close="noteOverlay = null"
  />

  <RsvpOverlay v-if="rsvpOpen" :words="rsvpWords" @close="rsvpOpen = false" />

  <HighlightPopover
    v-if="popover"
    :highlight="popover.highlight"
    :x="popover.x"
    :y="popover.y"
    :source-url="article?.url"
    @remove="removeHighlight"
    @close="popover = null"
  />

  <ReadAloudBar
    :state="readAloud"
    :title="article?.title"
    :status-text="statusText"
    :engine-label="engineLabel"
    :just-ready="justReady"
    :active-voice="activeVoice"
    :voices="voices"
    :studio3-live="studio3Live"
    :loading-voices="loadingVoices"
    :index="ttsIndex"
    :count="ttsCount"
    :progress="ttsProgress"
    :buffered-count="bufferedCount"
    :buffered-progress="bufferedProgress"
    :elapsed-sec="elapsedSec"
    :total-sec="totalSec"
    :rate="playbackRate"
    :auto-follow="autoFollow"
    :follow-paused-by-user="followPausedByUser"
    @toggle-pause="pauseResumeReadAloud"
    @skip="skipTtsChunk"
    @seek="seekToProgress"
    @cycle-rate="cyclePlaybackRate"
    @pick-voice="switchVoice"
    @open-voice-picker="ensureVoices(true)"
    @resume-follow="resumeFollow"
    @toggle-follow="toggleAutoFollow"
    @stop="stopReadAloud"
  />
</template>

<script setup lang="ts">
import { formatRelativeDate } from '~/utils/formatDate'
import { cardImageUrl, stripHtml } from '~/utils/cardData'
import { processArticleContent } from '~/utils/processArticleContent'
import { looksLikePlainText } from '~/utils/paragraphize'
import { looksTruncated } from '~/utils/truncation'
import { xShareUrl, threadsShareUrl } from '~/utils/share'
import { tokenizeWords } from '~/utils/rsvp'
import { nextUnreadId, prevUnreadId } from '~/utils/grid'
import { readingMinutes } from '~/utils/routes'
import { renderNoteHtml } from '~/utils/hashtags'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'
import { extractYouTubeVideoId } from '~/utils/youtube'
import type { Highlight } from '~/composables/useHighlights'
import type { TasteReason } from '~/types'

// Key by path so navigating article → next article mounts a fresh instance
definePageMeta({ key: (route) => route.fullPath })

const route = useRoute()
const router = useRouter()
const id = Number(route.params.id)

const { isSaved, saveArticle, unsaveArticle, ensureSavedArticleIds, savedArticleIds } = useSavedArticles()
const { isGoodRead, seedGoodRead, toggleGoodRead } = useGoodReads()
const { elevate } = useElevate()
const { personal } = useAuth()
const { feeds } = useFeeds()
const { markAsRead, markReadLocally, loadArticle, articles: contextArticles } = useArticles()
const { showSuccess, showError } = useToast()

const article = ref<any>(null)
const error = ref<string | null>(null)
const fetchingFullText = ref(false)
const elevating = ref(false)
const markingRead = ref(false)
const leadImageFailed = ref(false)

const articleEl = ref<HTMLElement | null>(null)

const saved = computed(() => isSaved(id))
const goodRead = computed(() => isGoodRead(id))
const deckUnread = computed(() =>
  feeds.value.reduce((sum: number, f: any) => sum + (f.kind === 'found' ? 0 : (f.unreadCount || 0)), 0),
)
const relativeDate = computed(() =>
  article.value?.publishedAt ? formatRelativeDate(article.value.publishedAt) : '',
)
const sanitizedContent = computed(() =>
  processArticleContent(article.value?.content || article.value?.summary, { title: article.value?.title }) ?? '',
)
const minutes = computed(() => readingMinutes(sanitizedContent.value || article.value?.summary))

watch(() => article.value?.imageUrl, () => {
  leadImageFailed.value = false
})

const youtubeVideoId = computed(() => extractYouTubeVideoId(article.value?.url))
const readerReasons = computed<TasteReason[]>(() =>
  ((article.value?.tasteReasons as TasteReason[] | undefined) || []).filter((r) => r.impact >= 0).slice(0, 3),
)

// Show the lead image above the prose only when the article has a usable lead
// image that isn't already rendered as an <img> inside the body.
const leadImage = computed(() => {
  if (leadImageFailed.value || youtubeVideoId.value) return null
  const url = cardImageUrl(article.value?.imageUrl)
  if (!url) return null
  const html = sanitizedContent.value
  if (html && /<img\b/i.test(html)) return null
  return url
})

const nextArticle = computed(() => {
  const nextId = nextUnreadId(contextArticles.value, savedArticleIds.value, id)
  if (nextId === null) return null
  return contextArticles.value.find((a) => a.id === nextId) ?? null
})

// ── RSVP (speed read) ───────────────────────────────────────────────────────
const rsvpOpen = ref(false)
const rsvpWords = computed(() => tokenizeWords(stripHtml(sanitizedContent.value)))

function openRsvp() {
  if (!rsvpWords.value.length) return
  rsvpOpen.value = true
}

// ── Highlights, Read-Aloud, Progress ────────────────────────────────────────
const {
  highlights, pill, noteOverlay, savingNote, popover,
  repaintHighlights, loadHighlights, onSelect, startHighlight, saveHighlight,
  onArticleClick, removeHighlight,
} = useArticleHighlights(id, articleEl)

const notedHighlights = computed(() =>
  highlights.value.filter((h) => Boolean(h.note && h.note.trim())),
)

function openHighlightNote(h: Highlight, e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  popover.value = { highlight: h, x: rect.left, y: rect.bottom }
}

const {
  voices, studio3Live, loadingVoices, selectedVoiceId, ensureVoices,
} = useTtsVoices()

const {
  readAloud, activeVoice, engineLabel, statusText, justReady,
  ttsIndex, ttsCount, ttsProgress, bufferedCount, bufferedProgress,
  elapsedSec, totalSec, playbackRate, activeHighlightRect,
  autoFollow, followPausedByUser,
  cyclePlaybackRate, switchVoice, toggleReadAloud, pauseResumeReadAloud,
  skipTtsChunk, seekToProgress, jumpToClientPoint, resumeFollow, toggleAutoFollow,
  stopReadAloud,
} = useReadAloud({ articleEl, article })

function onBodyClick(e: MouseEvent) {
  onArticleClick(e)
  if (readAloud.value === 'idle') return
  const target = e.target as HTMLElement | null
  if (target?.closest('a, button, mark, img, video, summary, details, pre, code, input, textarea')) return
  const sel = typeof window !== 'undefined' ? window.getSelection() : null
  if (sel && !sel.isCollapsed) return
  jumpToClientPoint(e.clientX, e.clientY)
}

const {
  scrollPercent, updateProgress, persistProgress, scheduleProgressSave,
  restoreReadingPosition, onVisibilityChange,
} = useReadingProgress(id, article)

watch(sanitizedContent, () => nextTick().then(repaintHighlights))
watch(sanitizedContent, () => nextTick().then(updateProgress))

const THIN_CHARS = 1200

onMounted(async () => {
  ensureSavedArticleIds().catch(() => {})
  if (personal.value) ensureVoices().catch(() => {})
  try {
    article.value = await loadArticle(id)
  } catch (err: any) {
    error.value = err.data?.statusMessage || 'Could not load the article'
    return
  }
  seedGoodRead(id, !!article.value?.isGoodRead)

  const content = article.value?.content || ''
  const visible = stripHtml(content)
  const status = article.value?.fullTextStatus
  const upgradable =
    article.value?.feedKind !== 'found' && status !== 'failed' && status !== 'skipped'
  const thin = visible.length < THIN_CHARS && status !== 'fetched'
  const truncated = looksTruncated(content, article.value?.url) && status !== 'fetched'
  if (upgradable && (thin || truncated)) {
    fetchingFullText.value = true
    try {
      const upgraded = await $fetch<{ status: string; content?: string | null; imageUrl?: string | null }>(
        `/api/articles/${id}/fetch-fulltext`,
        { method: 'POST' },
      )
      if (upgraded.status === 'fetched' && upgraded.content) {
        article.value = {
          ...article.value,
          content: upgraded.content,
          fullTextStatus: 'fetched',
          imageUrl: upgraded.imageUrl ?? article.value.imageUrl,
        }
      }
    } catch {
      // Keep the excerpt — original link is in the topbar.
    } finally {
      fetchingFullText.value = false
    }
  } else if (upgradable && looksLikePlainText(content)) {
    try {
      const upgraded = await $fetch<{ status: string; content?: string | null; imageUrl?: string | null }>(
        `/api/articles/${id}/fetch-fulltext`,
        { method: 'POST' },
      )
      if (upgraded.status === 'fetched' && upgraded.content) {
        article.value = {
          ...article.value,
          content: upgraded.content,
          fullTextStatus: 'fetched',
          imageUrl: upgraded.imageUrl ?? article.value.imageUrl,
        }
      }
    } catch {
      // Keep the paragraphized plain text.
    }
  }

  await loadHighlights(article.value?.highlights)
  await restoreReadingPosition()
})

function goBack() {
  if (window.history.length > 1) router.back()
  else navigateTo('/')
}

async function toggleSaveAction() {
  try {
    if (saved.value) { await unsaveArticle(id); showSuccess('Removed from shelf') }
    else { await saveArticle(id); showSuccess('Saved to shelf') }
  } catch { showError('Could not update the shelf') }
}

async function toggleGoodReadAction() {
  const marking = !goodRead.value
  try {
    await toggleGoodRead(id)
    showSuccess(marking ? 'Marked as a good read' : 'Good-read mark removed')
  } catch { showError('Could not update good reads') }
}

async function elevateAction() {
  if (!personal.value || elevating.value) return
  elevating.value = true
  try {
    await elevate(id)
    markReadLocally?.(id, true)
    showSuccess('Elevated to SFL')
  } catch {
    showError('Could not reach SFL')
  } finally {
    elevating.value = false
  }
}

async function markReadAndReturn() {
  if (markingRead.value) return
  markingRead.value = true
  try {
    await markAsRead(id, true)
    const nextId = nextUnreadId(contextArticles.value, savedArticleIds.value, id)
    if (nextId !== null) navigateTo(`/article/${nextId}`, { replace: true })
    else goBack()
  } catch {
    showError('Could not mark as read')
    markingRead.value = false
  }
}

function goToAdjacent(dir: 1 | -1) {
  const find = dir === 1 ? nextUnreadId : prevUnreadId
  const targetId = find(contextArticles.value, savedArticleIds.value, id)
  if (targetId !== null) navigateTo(`/article/${targetId}`, { replace: true })
}

function openOriginal() {
  if (article.value?.url) window.open(article.value.url, '_blank', 'noopener')
}

function shareTo(target: 'x' | 'threads') {
  const url = article.value?.url
  if (!url) return
  const title = article.value?.title
  const intent = target === 'x' ? xShareUrl(title, url) : threadsShareUrl(url)
  window.open(intent, '_blank', 'noopener')
}

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  if (e.target instanceof HTMLElement && e.target.isContentEditable) return
  if (noteOverlay.value || rsvpOpen.value) return
  if (popover.value) {
    if (e.key === 'Escape') { e.preventDefault(); popover.value = null }
    return
  }
  if (readAloud.value !== 'idle') {
    if (e.key === ' ') { e.preventDefault(); pauseResumeReadAloud(); return }
    if (e.key === 'ArrowLeft') { e.preventDefault(); skipTtsChunk(-1); return }
    if (e.key === 'ArrowRight') { e.preventDefault(); skipTtsChunk(1); return }
    if (e.key === 'Escape') { e.preventDefault(); stopReadAloud(); return }
  }
  if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack() }
  else if (e.key === 's') toggleSaveAction()
  else if (e.key === 'r' || e.key === 'x' || e.key === 'e') markReadAndReturn()
  else if (e.key === 'j') goToAdjacent(1)
  else if (e.key === 'k') goToAdjacent(-1)
  else if (e.key === 'E' && e.shiftKey) elevateAction()
  else if (e.key === 'v' || e.key === 'o') openOriginal()
  else if (e.key === 'g') toggleGoodReadAction()
  else if (e.key === 'h') startHighlight()
  else if (e.key === 'w') openRsvp()
  else if (e.key === 'l') toggleReadAloud()
}

let scrollRaf: number | null = null
function onScroll() {
  if (pill.value) pill.value = null
  scheduleProgressSave()
  if (scrollRaf === null) {
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null
      updateProgress()
    })
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  document.addEventListener('selectionchange', onSelect)
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', updateProgress, { passive: true })
  document.addEventListener('visibilitychange', onVisibilityChange)
  updateProgress()
})
onUnmounted(() => {
  if (scrollRaf !== null) cancelAnimationFrame(scrollRaf)
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('selectionchange', onSelect)
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', updateProgress)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  persistProgress()
  stopReadAloud()
})
</script>

<style scoped>
.article-header {
  margin-bottom: 34px;
}

.article-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
  line-height: 18px;
  color: var(--ink-secondary);
  margin-bottom: 18px;
}

.meta-source {
  color: var(--ink-primary);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.meta-dot {
  color: var(--ink-byline);
}

.article-title {
  font-family: var(--font-reading);
  font-size: 38px;
  line-height: 1.18;
  font-weight: 500;
  letter-spacing: -0.9px;
  color: var(--ink-primary);
  margin: 0;
}

.lead-figure {
  margin: 0 0 36px;
  text-align: center;
}

.lead-figure img {
  display: block;
  max-width: 100%;
  width: auto;
  height: auto;
  max-height: 75vh;
  margin: 0 auto;
  border-radius: var(--radius-img);
  outline: 1px solid rgba(255, 255, 255, 0.08);
  outline-offset: -1px;
}

@media (max-width: 640px) {
  .article-title {
    font-size: 29px;
    line-height: 1.2;
  }

  .lead-figure {
    margin: 0 0 28px;
  }
}
</style>
