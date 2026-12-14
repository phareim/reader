import type { Ref } from 'vue'
import { rangeForOffsets } from '~/utils/highlightDom'
import {
  activeSentenceAtFraction,
  buildReadAloudPlan,
  estimateDurationSec,
  extractArticleBlocks,
  findChunkIndexForOffset,
  TTS,
  type ChunkSpan,
  type TtsChunk,
} from '~/utils/tts'
import { DEFAULT_TTS_VOICE, type TtsVoiceOption } from '~/composables/useTtsVoices'

export type ReadAloudState = 'idle' | 'preparing' | 'playing' | 'paused' | 'buffering'
export const TTS_RATES = [1.0, 1.25, 1.5, 1.75] as const
export type TtsRate = (typeof TTS_RATES)[number]
const TTS_RATE_STORAGE_KEY = 'reader:ttsRate'
const LOOKAHEAD_CHUNKS = 3

interface CachedChunkAudio {
  blob: Blob
  engine: string
  durationSec: number | null
}

/**
 * The reading voice, for one article.
 *
 * Splits the rendered article into block- and sentence-aware chunks (≤260 chars
 * by default for SlopCore Chatterbox-Turbo prosody + crisp time-to-first-word),
 * streams chunk 0 immediately, and sequentially prefetches up to 3 chunks ahead
 * so transitions are gapless without fighting Studio 3's single GPU lock.
 *
 * One reused `<audio>` element keeps iOS Safari's gesture unlock valid across
 * chunk transitions. `ttsToken` + `AbortController` cleanly invalidate in-flight
 * fetches on stop, skip, voice switch, or unmount.
 *
 * While playing, the exact currently spoken sentence is softly illuminated via
 * the CSS Custom Highlight API (`tts-reading` + faint `tts-context`) AND tracked
 * by a gliding left-margin reading rail (`activeHighlightRect`), while smooth
 * auto-scroll keeps the active sentence in the calm reading zone and politely
 * yields if the user scrolls manually.
 *
 * **The caller must call `stopReadAloud()` on unmount.**
 */
export function useReadAloud(opts: {
  /** The rendered article body — the source of both text and highlight ranges. */
  articleEl: Ref<HTMLElement | null>
  /** For the lock-screen metadata; reads `.title` / `.feedTitle`. */
  article: Ref<any>
}) {
  const { articleEl, article } = opts
  const { showError } = useToast()
  const { selectedVoice, selectVoice, ensureVoices } = useTtsVoices()

  const readAloud = ref<ReadAloudState>('idle')
  const activeVoice = ref<TtsVoiceOption>(DEFAULT_TTS_VOICE)
  const activeEngine = ref<string>('')
  const ttsIndex = ref(0)
  const ttsCount = ref(0)
  const ttsChunkFraction = ref(0) // 0..1 through the current chunk's audio
  const bufferedCount = ref(0)
  const contiguousBufferedEnd = ref(0) // exclusive chunk index buffered from current index
  const playbackRate = ref<TtsRate>(loadStoredRate())
  const preparingElapsedMs = ref(0)
  const justReady = ref(false)
  const activeSentenceText = ref('')
  const activeHighlightRect = ref<{ top: number; height: number } | null>(null)
  const autoFollow = ref(true)
  const followPausedByUser = ref(false)
  const chunkDurations = ref<(number | null)[]>([])

  function loadStoredRate(): TtsRate {
    try {
      const stored = Number(typeof localStorage !== 'undefined' ? localStorage.getItem(TTS_RATE_STORAGE_KEY) : NaN)
      if ((TTS_RATES as readonly number[]).includes(stored)) return stored as TtsRate
    } catch {
      // Best-effort persistence only
    }
    return 1.0
  }

  function setPlaybackRate(rate: TtsRate) {
    playbackRate.value = rate
    if (ttsAudio) ttsAudio.playbackRate = rate
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(TTS_RATE_STORAGE_KEY, String(rate))
    } catch {
      // Best-effort persistence only
    }
  }

  function cyclePlaybackRate() {
    const idx = TTS_RATES.indexOf(playbackRate.value)
    setPlaybackRate(TTS_RATES[(idx + 1) % TTS_RATES.length])
  }

  let ttsAudio: HTMLAudioElement | null = null
  let ttsChunks: TtsChunk[] = []
  let ttsCache: (CachedChunkAudio | null)[] = []
  let ttsInFlight: (Promise<CachedChunkAudio> | null)[] = []
  let ttsAbort: AbortController | null = null
  let ttsToken = 0
  let ttsUrl: string | null = null
  let ttsCharsBefore: number[] = []
  let ttsCharsTotal = 0
  let activeSentenceKey = ''
  let programmaticScrollUntil = 0
  let preparingTimer: ReturnType<typeof setInterval> | null = null
  let readyPulseTimer: ReturnType<typeof setTimeout> | null = null
  let prefetchRunning = false

  const ttsProgress = computed(() => {
    if (!ttsCount.value || !ttsCharsTotal) return 0
    const len = ttsChunks[ttsIndex.value]?.text.length ?? 0
    const done = (ttsCharsBefore[ttsIndex.value] ?? 0) + ttsChunkFraction.value * len
    return Math.min(100, (done / ttsCharsTotal) * 100)
  })

  const bufferedProgress = computed(() => {
    if (!ttsCount.value || !ttsCharsTotal) return 0
    const endIdx = Math.min(ttsChunks.length, Math.max(ttsIndex.value, contiguousBufferedEnd.value))
    if (endIdx <= 0) return 0
    if (endIdx >= ttsChunks.length) return 100
    const chars = ttsCharsBefore[endIdx] ?? 0
    return Math.min(100, (chars / ttsCharsTotal) * 100)
  })

  const totalSec = computed(() => {
    if (!ttsChunks.length) return 0
    const rate = playbackRate.value
    const durs = chunkDurations.value
    let total = 0
    for (let i = 0; i < ttsChunks.length; i++) {
      const measured = durs[i]
      total += measured != null && Number.isFinite(measured)
        ? measured / rate
        : estimateDurationSec(ttsChunks[i].text.length, rate)
    }
    return total
  })

  const elapsedSec = computed(() => {
    if (!ttsChunks.length) return 0
    const rate = playbackRate.value
    const durs = chunkDurations.value
    let acc = 0
    for (let i = 0; i < ttsIndex.value && i < ttsChunks.length; i++) {
      const measured = durs[i]
      acc += measured != null && Number.isFinite(measured)
        ? measured / rate
        : estimateDurationSec(ttsChunks[i].text.length, rate)
    }
    const curMeasured = durs[ttsIndex.value]
    const curDur = curMeasured != null && Number.isFinite(curMeasured)
      ? curMeasured / rate
      : estimateDurationSec(ttsChunks[ttsIndex.value]?.text.length ?? 0, rate)
    return acc + curDur * ttsChunkFraction.value
  })

  const engineLabel = computed(() => {
    const e = activeEngine.value
    if (e === 'studio3-chatterbox-turbo') return 'Cloned'
    if (e === 'openai-persona' || e === 'openai-fallback') return 'Studio'
    if (e === 'magpie' || e === 'openai') return 'Standard'
    if (activeVoice.value.kind === 'slopcore') {
      return activeVoice.value.engine === 'chatterbox' ? 'Cloned' : 'Studio'
    }
    return 'Standard'
  })

  const statusText = computed(() => {
    const first = activeVoice.value.firstName || activeVoice.value.name
    if (readAloud.value === 'preparing') {
      if (preparingElapsedMs.value >= 3500) {
        return activeVoice.value.kind === 'slopcore'
          ? `Warming up ${first}'s voice…`
          : 'Still preparing voice…'
      }
      return activeVoice.value.kind === 'slopcore'
        ? `Preparing ${first}'s voice…`
        : 'Preparing reading voice…'
    }
    if (readAloud.value === 'buffering') {
      return `Buffering passage ${ttsIndex.value + 1} of ${ttsCount.value}…`
    }
    if (activeSentenceText.value) return activeSentenceText.value
    return article.value?.title || `Passage ${ttsIndex.value + 1} of ${ttsCount.value}`
  })

  function recomputeBufferMetrics() {
    let total = 0
    for (let i = 0; i < ttsCache.length; i++) {
      if (ttsCache[i]) total++
    }
    bufferedCount.value = total
    let end = ttsIndex.value
    while (end < ttsCache.length && ttsCache[end]) end++
    contiguousBufferedEnd.value = end
  }

  function startPreparingClock() {
    stopPreparingClock()
    preparingElapsedMs.value = 0
    const t0 = Date.now()
    preparingTimer = setInterval(() => {
      preparingElapsedMs.value = Date.now() - t0
    }, 350)
  }

  function stopPreparingClock() {
    if (preparingTimer) {
      clearInterval(preparingTimer)
      preparingTimer = null
    }
  }

  function triggerReadyPulse() {
    if (readyPulseTimer) clearTimeout(readyPulseTimer)
    justReady.value = true
    readyPulseTimer = setTimeout(() => {
      justReady.value = false
      readyPulseTimer = null
    }, 1800)
  }

  function fetchChunk(i: number, token: number): Promise<CachedChunkAudio> {
    if (ttsCache[i]) return Promise.resolve(ttsCache[i]!)
    if (ttsInFlight[i]) return ttsInFlight[i]!

    const voice = activeVoice.value
    const payload: Record<string, string> = { text: ttsChunks[i].text }
    if (voice.kind === 'slopcore') payload.speaker = voice.id

    const signal = ttsAbort?.signal
    const req = fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    }).then(async (res) => {
      if (!res.ok) {
        throw new Error(`TTS HTTP ${res.status}`)
      }
      const blob = await res.blob()
      const engine = res.headers.get('x-tts-engine') || ''
      const entry: CachedChunkAudio = { blob, engine, durationSec: null }
      if (token === ttsToken) {
        ttsCache[i] = entry
        if (engine) activeEngine.value = engine
        recomputeBufferMetrics()
      }
      return entry
    }).finally(() => {
      if (token === ttsToken) ttsInFlight[i] = null
    })

    ttsInFlight[i] = req
    return req
  }

  /** Sequentially warm up to LOOKAHEAD_CHUNKS ahead of the current playback position. */
  async function pumpPrefetch(token: number) {
    if (prefetchRunning) return
    prefetchRunning = true
    try {
      while (token === ttsToken && readAloud.value !== 'idle') {
        let nextIdx = -1
        const limit = Math.min(ttsChunks.length, ttsIndex.value + 1 + LOOKAHEAD_CHUNKS)
        for (let k = ttsIndex.value + 1; k < limit; k++) {
          if (!ttsCache[k] && !ttsInFlight[k]) {
            nextIdx = k
            break
          }
        }
        if (nextIdx < 0) break
        try {
          await fetchChunk(nextIdx, token)
        } catch {
          // Stop prefetching on transient error; foreground playback will retry if needed.
          break
        }
      }
    } finally {
      prefetchRunning = false
    }
  }

  function clearTtsHighlight() {
    const cssAny = (globalThis as any).CSS
    cssAny?.highlights?.delete('tts-reading')
    cssAny?.highlights?.delete('tts-context')
    activeHighlightRect.value = null
    activeSentenceKey = ''
  }

  function scrollRangeIntoBand(range: Range, force = false) {
    if (!force && (!autoFollow.value || followPausedByUser.value)) return
    const rect = range.getBoundingClientRect()
    if (!rect.height) return
    const topBound = 92 // safely below sticky 56px topbar
    const bottomBound = Math.max(topBound + 120, window.innerHeight - 160) // safely above floating player
    const outOfBand = rect.top < topBound || rect.bottom > bottomBound
    if (!force && !outOfBand) return
    const desiredTop = Math.max(topBound + 16, Math.round(window.innerHeight * 0.28))
    const targetY = Math.max(0, window.scrollY + rect.top - desiredTop)
    programmaticScrollUntil = Date.now() + 750
    window.scrollTo({ top: targetY, behavior: 'smooth' })
  }

  function updateGutterRect(root: HTMLElement, range: Range) {
    const anchorEl = root.parentElement || root
    const anchorRect = anchorEl.getBoundingClientRect()
    if (anchorRect.height <= 0) return
    const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    let top: number
    let bottom: number
    if (clientRects.length > 0) {
      top = Math.min(...clientRects.map((r) => r.top))
      bottom = Math.max(...clientRects.map((r) => r.bottom))
    } else {
      const rect = range.getBoundingClientRect()
      if (rect.height <= 0) return
      top = rect.top
      bottom = rect.bottom
    }
    activeHighlightRect.value = {
      top: Math.max(0, Math.round(top - anchorRect.top)),
      height: Math.max(20, Math.round(bottom - top)),
    }
  }

  /** Paint the exact active sentence (+ soft chunk context) and smoothly follow it. */
  function syncVisualFollow(chunkIdx: number, fraction: number, opts: { forceScroll?: boolean; skipScroll?: boolean } = {}) {
    const root = articleEl.value
    const chunk = ttsChunks[chunkIdx]
    if (!root || !chunk) {
      clearTtsHighlight()
      return
    }
    const sentence = activeSentenceAtFraction(chunk, fraction)
    const key = `${chunkIdx}:${sentence.span.start}:${sentence.span.end}`
    const sentenceChanged = key !== activeSentenceKey

    if (!sentenceChanged && !opts.forceScroll && !opts.skipScroll) return

    activeSentenceKey = key
    activeSentenceText.value = sentence.text

    const sentenceRange = rangeForOffsets(root, sentence.span.start, sentence.span.end)
    if (!sentenceRange) {
      clearTtsHighlight()
      return
    }

    const cssAny = (globalThis as any).CSS
    const HighlightCtor = (globalThis as any).Highlight
    if (cssAny?.highlights && HighlightCtor) {
      cssAny.highlights.set('tts-reading', new HighlightCtor(sentenceRange))
      if (chunk.sentences.length > 1) {
        const chunkRange = rangeForOffsets(root, chunk.span.start, chunk.span.end)
        if (chunkRange) cssAny.highlights.set('tts-context', new HighlightCtor(chunkRange))
      } else {
        cssAny.highlights.delete('tts-context')
      }
    }

    updateGutterRect(root, sentenceRange)
    if (!opts.skipScroll) {
      scrollRangeIntoBand(sentenceRange, Boolean(opts.forceScroll))
    }
  }

  function onUserScrollIntent() {
    if (readAloud.value === 'idle' || !autoFollow.value) return
    if (Date.now() < programmaticScrollUntil) return
    // Only mark follow paused if the active sentence has actually moved away from the reading band.
    const root = articleEl.value
    const chunk = ttsChunks[ttsIndex.value]
    if (!root || !chunk) return
    const sentence = activeSentenceAtFraction(chunk, ttsChunkFraction.value)
    const range = rangeForOffsets(root, sentence.span.start, sentence.span.end)
    if (!range) return
    const rect = range.getBoundingClientRect()
    if (rect.top < 50 || rect.bottom > window.innerHeight - 90) {
      followPausedByUser.value = true
    }
  }

  function onLayoutShift() {
    if (readAloud.value === 'idle') return
    syncVisualFollow(ttsIndex.value, ttsChunkFraction.value, { skipScroll: true })
  }

  let listenersAttached = false
  let resizeObserver: ResizeObserver | null = null
  function attachFollowListeners() {
    if (listenersAttached || typeof window === 'undefined') return
    listenersAttached = true
    window.addEventListener('wheel', onUserScrollIntent, { passive: true })
    window.addEventListener('touchmove', onUserScrollIntent, { passive: true })
    window.addEventListener('resize', onLayoutShift, { passive: true })
    if (typeof ResizeObserver !== 'undefined' && articleEl.value) {
      resizeObserver = new ResizeObserver(() => onLayoutShift())
      resizeObserver.observe(articleEl.value)
    }
  }

  function detachFollowListeners() {
    if (!listenersAttached || typeof window === 'undefined') return
    listenersAttached = false
    window.removeEventListener('wheel', onUserScrollIntent)
    window.removeEventListener('touchmove', onUserScrollIntent)
    window.removeEventListener('resize', onLayoutShift)
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
  }

  function resumeFollow() {
    autoFollow.value = true
    followPausedByUser.value = false
    syncVisualFollow(ttsIndex.value, ttsChunkFraction.value, { forceScroll: true })
  }

  function toggleAutoFollow() {
    if (!autoFollow.value || followPausedByUser.value) {
      resumeFollow()
    } else {
      autoFollow.value = false
      followPausedByUser.value = false
    }
  }

  async function playTtsChunk(i: number, token: number, opts: { isFirst?: boolean; forceScroll?: boolean } = {}) {
    const wasCached = Boolean(ttsCache[i])
    ttsIndex.value = i
    ttsChunkFraction.value = 0
    recomputeBufferMetrics()
    syncVisualFollow(i, 0, { forceScroll: Boolean(opts.forceScroll) })

    if (!wasCached) {
      readAloud.value = opts.isFirst ? 'preparing' : 'buffering'
      if (opts.isFirst) startPreparingClock()
    }

    const entry = await fetchChunk(i, token)
    if (token !== ttsToken) return
    stopPreparingClock()

    // Start warming up the next 3 chunks sequentially while this one plays
    pumpPrefetch(token).catch(() => {})

    if (ttsUrl) URL.revokeObjectURL(ttsUrl)
    ttsUrl = URL.createObjectURL(entry.blob)
    if (!ttsAudio) ttsAudio = new Audio()
    const audio = ttsAudio
    audio.src = ttsUrl
    audio.playbackRate = playbackRate.value

    audio.onloadedmetadata = () => {
      if (token !== ttsToken) return
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        entry.durationSec = audio.duration
        const next = chunkDurations.value.slice()
        next[i] = audio.duration
        chunkDurations.value = next
      }
    }

    audio.onended = () => {
      if (token !== ttsToken) return
      if (i + 1 < ttsChunks.length) {
        playTtsChunk(i + 1, token).catch(() => {
          if (token === ttsToken) {
            stopReadAloud()
            showError('The reading voice dropped out')
          }
        })
      } else {
        stopReadAloud()
      }
    }

    audio.ontimeupdate = () => {
      if (token !== ttsToken) return
      const d = audio.duration
      const frac = Number.isFinite(d) && d > 0 ? audio.currentTime / d : 0
      ttsChunkFraction.value = frac
      syncVisualFollow(i, frac)
    }

    // Lock screen / hardware keys can pause/play the element directly
    audio.onpause = () => {
      if (token === ttsToken && readAloud.value === 'playing' && !audio.ended) {
        readAloud.value = 'paused'
      }
    }
    audio.onplay = () => {
      if (token === ttsToken && readAloud.value === 'paused') {
        readAloud.value = 'playing'
      }
    }

    await audio.play()
    if (token === ttsToken) {
      const becameReady = opts.isFirst || readAloud.value === 'preparing'
      readAloud.value = 'playing'
      if (becameReady) triggerReadyPulse()
    }
  }

  function buildChunksFromDom(voice: TtsVoiceOption): TtsChunk[] {
    const root = articleEl.value
    if (!root) return []
    const blocks = extractArticleBlocks(root)
    const maxChunkChars = voice.kind === 'slopcore' ? TTS.SENTENCE_CHUNK_CHARS : 340
    return buildReadAloudPlan(blocks, { maxChunkChars })
  }

  /**
   * Start reading the article with a specific narrator (or the persisted default).
   * If already reading with a different narrator, seamlessly switches voice from
   * the current passage without losing the user's spot.
   */
  async function startReadAloud(voice?: TtsVoiceOption, startIndex?: number) {
    let chosen = voice
    if (!chosen) {
      await ensureVoices()
      chosen = selectedVoice.value
    }
    selectVoice(chosen.id)

    const wasActive = readAloud.value !== 'idle'
    const preservedOffset = wasActive && ttsChunks[ttsIndex.value]
      ? ttsChunks[ttsIndex.value].span.start
      : null

    const chunks = buildChunksFromDom(chosen)
    if (!chunks.length) return

    // Abort any prior session fetches
    if (ttsAbort) ttsAbort.abort()
    ttsAbort = new AbortController()
    const token = ++ttsToken
    if (ttsAudio) ttsAudio.pause()

    activeVoice.value = chosen
    activeEngine.value = ''
    ttsChunks = chunks
    ttsCache = chunks.map(() => null)
    ttsInFlight = chunks.map(() => null)
    chunkDurations.value = chunks.map(() => null)
    ttsCharsBefore = []
    ttsCharsTotal = 0
    for (const c of chunks) {
      ttsCharsBefore.push(ttsCharsTotal)
      ttsCharsTotal += c.text.length
    }
    ttsCount.value = chunks.length
    bufferedCount.value = 0
    contiguousBufferedEnd.value = 0
    followPausedByUser.value = false

    let targetIdx = 0
    if (typeof startIndex === 'number' && startIndex >= 0 && startIndex < chunks.length) {
      targetIdx = startIndex
    } else if (preservedOffset !== null) {
      const mapped = findChunkIndexForOffset(chunks, preservedOffset)
      targetIdx = mapped >= 0 ? mapped : 0
    }

    ttsIndex.value = targetIdx
    ttsChunkFraction.value = 0
    readAloud.value = 'preparing'
    attachFollowListeners()
    setupMediaSession()

    try {
      await playTtsChunk(targetIdx, token, { isFirst: true, forceScroll: true })
    } catch (err: any) {
      if (token === ttsToken && err?.name !== 'AbortError') {
        stopReadAloud()
        showError(`Could not reach ${chosen.firstName || 'the reading voice'}`)
      }
    }
  }

  async function switchVoice(voice: TtsVoiceOption) {
    if (readAloud.value !== 'idle' && activeVoice.value.id === voice.id) {
      if (readAloud.value === 'paused') pauseResumeReadAloud()
      return
    }
    await startReadAloud(voice)
  }

  async function toggleReadAloud() {
    if (readAloud.value !== 'idle') {
      stopReadAloud()
      return
    }
    await startReadAloud()
  }

  function pauseResumeReadAloud() {
    if (!ttsAudio) return
    if (readAloud.value === 'playing') {
      ttsAudio.pause()
      readAloud.value = 'paused'
    } else if (readAloud.value === 'paused') {
      ttsAudio.play().catch(() => {})
      readAloud.value = 'playing'
    }
  }

  function jumpToChunk(next: number, opts: { forceScroll?: boolean } = {}) {
    if (readAloud.value === 'idle' || !ttsChunks.length) return
    const clamped = Math.max(0, Math.min(ttsChunks.length - 1, next))
    const token = ++ttsToken
    // Reset abort controller only if we don't have the target chunk cached — keep cached blobs!
    if (ttsAbort) ttsAbort.abort()
    ttsAbort = new AbortController()
    ttsInFlight = ttsChunks.map(() => null)
    ttsAudio?.pause()
    followPausedByUser.value = false
    playTtsChunk(clamped, token, { forceScroll: opts.forceScroll ?? true }).catch((err: any) => {
      if (token === ttsToken && err?.name !== 'AbortError') {
        stopReadAloud()
        showError('The reading voice dropped out')
      }
    })
  }

  function skipTtsChunk(delta: number) {
    if (readAloud.value === 'idle') return
    const next = ttsIndex.value + delta
    if (next < 0 || next >= ttsChunks.length) return
    jumpToChunk(next, { forceScroll: true })
  }

  /** Jump to an overall 0..1 fraction along the scrubber bar. */
  function seekToProgress(fraction: number) {
    if (readAloud.value === 'idle' || !ttsChunks.length || !ttsCharsTotal) return
    const f = Math.max(0, Math.min(1, fraction))
    const targetChar = f * ttsCharsTotal
    let targetIdx = ttsChunks.length - 1
    for (let i = 0; i < ttsChunks.length; i++) {
      const endChar = ttsCharsBefore[i] + ttsChunks[i].text.length
      if (targetChar <= endChar) {
        targetIdx = i
        break
      }
    }
    // Seeking within the currently loaded chunk? Seek audio directly for zero latency!
    if (targetIdx === ttsIndex.value && ttsAudio && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
      const localFrac = Math.max(0, Math.min(0.99, (targetChar - ttsCharsBefore[targetIdx]) / Math.max(1, ttsChunks[targetIdx].text.length)))
      ttsAudio.currentTime = localFrac * ttsAudio.duration
      ttsChunkFraction.value = localFrac
      syncVisualFollow(targetIdx, localFrac, { forceScroll: true })
      return
    }
    jumpToChunk(targetIdx, { forceScroll: true })
  }

  /** Jump to the sentence under a click point (x, y) inside the article body. */
  function jumpToClientPoint(clientX: number, clientY: number): boolean {
    if (readAloud.value === 'idle' || !articleEl.value || !ttsChunks.length) return false
    const root = articleEl.value
    let container: Node | null = null
    let offset = 0
    const docAny = document as any
    if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(clientX, clientY)
      if (pos) {
        container = pos.offsetNode
        offset = pos.offset
      }
    } else if (typeof docAny.caretRangeFromPoint === 'function') {
      const range = docAny.caretRangeFromPoint(clientX, clientY)
      if (range) {
        container = range.startContainer
        offset = range.startOffset
      }
    }
    if (!container || !root.contains(container)) return false

    // Map (container, offset) into root.textContent character offset
    const boundary = document.createRange()
    try {
      boundary.setStart(container, offset)
      boundary.collapse(true)
    } catch {
      return false
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let charOffset = 0
    let node: Node | null
    while ((node = walker.nextNode())) {
      const text = node as Text
      if (boundary.comparePoint(text, text.length) <= 0) {
        charOffset += text.length
        continue
      }
      if (boundary.comparePoint(text, 0) > 0) break
      if (container === text) charOffset += offset
      break
    }

    const idx = findChunkIndexForOffset(ttsChunks, charOffset)
    if (idx < 0) return false
    jumpToChunk(idx, { forceScroll: false })
    return true
  }

  function stopReadAloud() {
    ttsToken++
    if (ttsAbort) {
      ttsAbort.abort()
      ttsAbort = null
    }
    stopPreparingClock()
    if (readyPulseTimer) {
      clearTimeout(readyPulseTimer)
      readyPulseTimer = null
    }
    if (ttsAudio) {
      ttsAudio.pause()
      ttsAudio.removeAttribute('src')
    }
    if (ttsUrl) {
      URL.revokeObjectURL(ttsUrl)
      ttsUrl = null
    }
    detachFollowListeners()
    clearTtsHighlight()
    teardownMediaSession()
    readAloud.value = 'idle'
    justReady.value = false
    ttsChunkFraction.value = 0
    bufferedCount.value = 0
    contiguousBufferedEnd.value = 0
    activeSentenceText.value = ''
    followPausedByUser.value = false
  }

  function setupMediaSession() {
    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined
    if (!ms) return
    try {
      const narrator = activeVoice.value.kind === 'slopcore' ? `${activeVoice.value.name} · ` : ''
      ms.metadata = new MediaMetadata({
        title: article.value?.title || 'Article',
        artist: `${narrator}${article.value?.feedTitle || 'The Reader'}`,
      })
      ms.setActionHandler('play', () => { if (readAloud.value === 'paused') pauseResumeReadAloud() })
      ms.setActionHandler('pause', () => { if (readAloud.value === 'playing') pauseResumeReadAloud() })
      ms.setActionHandler('stop', () => stopReadAloud())
      ms.setActionHandler('previoustrack', () => skipTtsChunk(-1))
      ms.setActionHandler('nexttrack', () => skipTtsChunk(1))
    } catch { /* best-effort */ }
  }

  function teardownMediaSession() {
    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined
    if (!ms) return
    try {
      for (const a of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack'] as const) {
        ms.setActionHandler(a, null)
      }
      ms.metadata = null
    } catch { /* best-effort */ }
  }

  return {
    readAloud,
    activeVoice,
    activeEngine,
    engineLabel,
    statusText,
    justReady,
    ttsIndex,
    ttsCount,
    ttsProgress,
    bufferedCount,
    bufferedProgress,
    elapsedSec,
    totalSec,
    playbackRate,
    activeSentenceText,
    activeHighlightRect,
    autoFollow,
    followPausedByUser,
    setPlaybackRate,
    cyclePlaybackRate,
    startReadAloud,
    switchVoice,
    toggleReadAloud,
    pauseResumeReadAloud,
    skipTtsChunk,
    jumpToChunk,
    seekToProgress,
    jumpToClientPoint,
    resumeFollow,
    toggleAutoFollow,
    stopReadAloud,
  }
}
