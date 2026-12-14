/**
 * Read-aloud (TTS) pure logic.
 *
 * The article body is spoken in short sentence-boundary chunks so:
 * 1. Time-to-first-word stays fast (~1–2s on Studio 3 Chatterbox-Turbo).
 * 2. Chatterbox-Turbo stays inside its optimal prosody length (~120–280 chars).
 * 3. Every sentence maps back to exact character offsets in `articleEl.textContent`
 *    so the active sentence can be subtly highlighted and kept smoothly in view
 *    as it is read aloud — with zero drift across chunk boundaries.
 */

export const TTS = {
  /** Legacy max characters per synthesis request (server caps at 3000). */
  MAX_CHUNK_CHARS: 1100,
  /** Sweet-spot chunk size for SlopCore Chatterbox & crisp sentence tracking. */
  SENTENCE_CHUNK_CHARS: 260,
  /** Approximate characters spoken per second at 1.0× speed (for time estimates). */
  CHARS_PER_SEC: 15.5,
} as const

export interface ChunkSpan {
  /** Inclusive character offset into the raw (un-normalized) source text. */
  start: number
  /** Exclusive character offset into the raw source text. */
  end: number
}

export interface ArticleTextBlock {
  /** Exact inclusive start offset into `rootEl.textContent`. */
  start: number
  /** Exact exclusive end offset into `rootEl.textContent`. */
  end: number
  /** Raw slice of `rootEl.textContent` for this block. */
  raw: string
  /** True for headings (H1-H6) so they breathe cleanly on their own when long enough. */
  isHeading?: boolean
}

export interface TtsSentence {
  text: string
  span: ChunkSpan
}

export interface TtsChunkSentence extends TtsSentence {
  /** Relative start fraction [0..1] inside its parent chunk. */
  weightStart: number
  /** Relative end fraction [0..1] inside its parent chunk. */
  weightEnd: number
}

export interface TtsChunk {
  index: number
  text: string
  span: ChunkSpan
  sentences: TtsChunkSentence[]
}

const BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'BLOCKQUOTE', 'FIGCAPTION', 'DT', 'DD',
  'TD', 'TH', 'DIV', 'SECTION', 'ARTICLE', 'PRE',
  'HEADER', 'FOOTER', 'ASIDE',
])

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

/** Common English & Norwegian abbreviations that end in '.' without ending a sentence. */
const ABBREV_RE = /(?:^|[\s([{"'“‘])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|eg|ie|e\.g|i\.e|Fig|No|Vol|ca|kl|kr|nr|m\.m|osv|bl\.a|f\.eks|dvs|pga|jf|tlf|s|p|[A-ZÆØÅ])\.$/

/**
 * Split plain text into chunks of at most `maxChars`, breaking on sentence
 * boundaries. A single sentence longer than `maxChars` is hard-split on word
 * boundaries (and mid-word only as a last resort). Whitespace is normalized;
 * empty input yields no chunks.
 */
export function chunkTextForTts(text: string, maxChars: number = TTS.MAX_CHUNK_CHARS): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return []

  // Sentence-ish units: split after terminal punctuation followed by space.
  const sentences = normalized.split(/(?<=[.!?…])\s+/)

  const chunks: string[] = []
  let current = ''
  const push = () => {
    if (current) { chunks.push(current); current = '' }
  }

  for (const sentence of sentences) {
    for (const piece of splitLongSentence(sentence, maxChars)) {
      if (!current) current = piece
      else if (current.length + 1 + piece.length <= maxChars) current += ' ' + piece
      else { push(); current = piece }
    }
  }
  push()
  return chunks
}

/**
 * Locate each chunk produced by `chunkTextForTts(raw)` back in the raw text,
 * as [start, end) character offsets.
 */
export function locateChunks(raw: string, chunks: string[]): (ChunkSpan | null)[] {
  const { normalized, map } = normalizeWithMap(raw, 0)

  let cursor = 0
  return chunks.map((chunk) => {
    if (!chunk) return null
    const idx = normalized.indexOf(chunk, cursor)
    if (idx < 0) return null
    cursor = idx + chunk.length
    return { start: map[idx], end: map[idx + chunk.length - 1] + 1 }
  })
}

/**
 * Walk a rendered article DOM element and extract block-level text slices while
 * preserving EXACT character offsets into `rootEl.textContent`. Prevents adjacent
 * block elements (`<h2>Title</h2><p>Body</p>`) from mashing together when spoken.
 */
export function extractArticleBlocks(rootEl: HTMLElement): ArticleTextBlock[] {
  const full = rootEl.textContent || ''
  if (!full.trim()) return []

  const blocks: ArticleTextBlock[] = []
  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT)
  let pos = 0
  let curBlockEl: Element | null = null
  let curStart = -1
  let curEnd = -1
  let curIsHeading = false

  const flush = () => {
    if (curStart >= 0 && curEnd > curStart) {
      const raw = full.slice(curStart, curEnd)
      if (raw.trim()) {
        blocks.push({ start: curStart, end: curEnd, raw, isHeading: curIsHeading })
      }
    }
    curStart = -1
    curEnd = -1
    curIsHeading = false
  }

  let prevTextNode: Node | null = null
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = node as Text
    const len = text.length
    const nodeStart = pos
    pos += len
    if (len === 0) continue

    const blockEl = nearestBlockAncestor(text, rootEl)
    const hasBrBetween = prevTextNode !== null && blockEl === curBlockEl && brBetween(prevTextNode, text, blockEl || rootEl)

    if (blockEl !== curBlockEl || hasBrBetween) {
      flush()
      curBlockEl = blockEl
      curStart = nodeStart
      curEnd = pos
      curIsHeading = blockEl !== null && HEADING_TAGS.has(blockEl.tagName)
    } else {
      if (curStart < 0) curStart = nodeStart
      curEnd = pos
    }
    prevTextNode = text
  }
  flush()
  return blocks
}

/**
 * Split one raw block into spoken sentences with exact [start, end) offsets in
 * the parent `rootEl.textContent`. Respects common abbreviations and splits
 * over-long sentences cleanly on clause/word boundaries.
 */
export function splitBlockIntoSentences(
  block: ArticleTextBlock,
  maxChars: number = TTS.SENTENCE_CHUNK_CHARS,
): TtsSentence[] {
  const { normalized, map } = normalizeWithMap(block.raw, block.start)
  if (!normalized) return []

  const spans: Array<{ normStart: number; normEnd: number }> = []
  let segStart = 0
  let i = 0
  while (i < normalized.length) {
    const ch = normalized[i]
    if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
      // Consume repeated punctuation and closing quotes/brackets
      let end = i + 1
      while (end < normalized.length && /[.!?…]/.test(normalized[end])) end++
      while (end < normalized.length && /["”’')\]»]/.test(normalized[end])) end++

      // Must be followed by whitespace (or end of block)
      if (end < normalized.length && normalized[end] === ' ') {
        const candidate = normalized.slice(segStart, end)
        const isDecimal = ch === '.' && i > 0 && /\d/.test(normalized[i - 1]) && i + 1 < normalized.length && /\d/.test(normalized[i + 1])
        const isAbbrev = ch === '.' && ABBREV_RE.test(candidate)
        if (!isDecimal && !isAbbrev) {
          spans.push({ normStart: segStart, normEnd: end })
          segStart = end + 1
          i = segStart
          continue
        }
      }
    }
    i++
  }
  if (segStart < normalized.length) {
    spans.push({ normStart: segStart, normEnd: normalized.length })
  }

  const out: TtsSentence[] = []
  for (const s of spans) {
    const pieceText = normalized.slice(s.normStart, s.normEnd).trim()
    if (!pieceText) continue
    if (pieceText.length <= maxChars) {
      out.push({
        text: pieceText,
        span: { start: map[s.normStart], end: map[s.normEnd - 1] + 1 },
      })
    } else {
      // Split long sentences on clause or word boundaries while keeping exact spans
      const subParts = splitLongNormRange(normalized, s.normStart, s.normEnd, maxChars)
      for (const sub of subParts) {
        const txt = normalized.slice(sub.normStart, sub.normEnd).trim()
        if (!txt) continue
        out.push({
          text: txt,
          span: { start: map[sub.normStart], end: map[sub.normEnd - 1] + 1 },
        })
      }
    }
  }
  return out
}

/**
 * Build a complete sentence-tracked read-aloud plan from article blocks (or a
 * plain text string fallback). Packs short sibling sentences up to `maxChunkChars`
 * while keeping per-sentence spans and proportional timing weights inside every chunk.
 */
export function buildReadAloudPlan(
  source: ArticleTextBlock[] | string,
  opts: { maxChunkChars?: number } = {},
): TtsChunk[] {
  const maxChars = opts.maxChunkChars ?? TTS.SENTENCE_CHUNK_CHARS
  const blocks: ArticleTextBlock[] = typeof source === 'string'
    ? splitPlainTextToBlocks(source)
    : source

  const chunks: TtsChunk[] = []
  let currentSentences: TtsSentence[] = []
  let currentLen = 0

  const flush = () => {
    if (!currentSentences.length) return
    const text = currentSentences.map((s) => s.text).join(' ')
    const span: ChunkSpan = {
      start: currentSentences[0].span.start,
      end: currentSentences[currentSentences.length - 1].span.end,
    }
    // Character-weighted timing fractions inside this chunk (+ small pause weight per sentence boundary)
    const weights = currentSentences.map((s, idx) =>
      Math.max(1, s.text.length) + (idx < currentSentences.length - 1 ? 8 : 0),
    )
    const totalWeight = weights.reduce((a, b) => a + b, 0)
    let acc = 0
    const weighted: TtsChunkSentence[] = currentSentences.map((s, idx) => {
      const weightStart = acc / totalWeight
      acc += weights[idx]
      const weightEnd = idx === currentSentences.length - 1 ? 1 : acc / totalWeight
      return { ...s, weightStart, weightEnd }
    })

    chunks.push({
      index: chunks.length,
      text,
      span,
      sentences: weighted,
    })
    currentSentences = []
    currentLen = 0
  }

  for (const block of blocks) {
    const sentences = splitBlockIntoSentences(block, maxChars)
    if (!sentences.length) continue

    // Headings stand cleanly on their own chunk so the voice pauses before body copy.
    if (block.isHeading) {
      flush()
      for (const s of sentences) {
        currentSentences.push(s)
        currentLen = s.text.length
        flush()
      }
      continue
    }

    // Keep separate paragraphs on their own chunks so paragraph breaks breathe naturally
    // and context highlights never straddle two paragraphs (merge only tiny <25-char fragments).
    if (currentLen >= 25) {
      flush()
    }

    for (const s of sentences) {
      const nextLen = currentLen === 0 ? s.text.length : currentLen + 1 + s.text.length
      if (currentSentences.length > 0 && nextLen > maxChars) {
        flush()
      }
      currentSentences.push(s)
      currentLen = currentLen === 0 ? s.text.length : currentLen + 1 + s.text.length
    }
  }
  flush()
  return chunks
}

/** Resolve which sentence inside `chunk` is active at playback fraction `0..1`. */
export function activeSentenceAtFraction(chunk: TtsChunk, fraction: number): TtsChunkSentence {
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0))
  for (const s of chunk.sentences) {
    if (f <= s.weightEnd) return s
  }
  return chunk.sentences[chunk.sentences.length - 1]
}

/** Find the chunk index whose span contains (or sits closest to) `charOffset`. */
export function findChunkIndexForOffset(chunks: TtsChunk[], charOffset: number): number {
  if (!chunks.length) return -1
  for (let i = 0; i < chunks.length; i++) {
    if (charOffset >= chunks[i].span.start && charOffset < chunks[i].span.end) {
      return i
    }
  }
  // Clicked on whitespace between chunks: snap to the nearest chunk
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < chunks.length; i++) {
    const dist = charOffset < chunks[i].span.start
      ? chunks[i].span.start - charOffset
      : charOffset - chunks[i].span.end
    if (dist < bestDist) {
      bestDist = dist
      bestIdx = i
    }
  }
  return bestIdx
}

/** Estimate spoken duration in seconds for a character count at `rate`. */
export function estimateDurationSec(chars: number, rate: number = 1): number {
  if (chars <= 0 || rate <= 0) return 0
  return chars / (TTS.CHARS_PER_SEC * rate)
}

/** Format seconds into `m:ss` (tabular-nums friendly). */
export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`
}

// ── Internal helpers ─────────────────────────────────────────────────────────

function normalizeWithMap(raw: string, baseOffset: number): { normalized: string; map: number[] } {
  const map: number[] = []
  let normalized = ''
  let pendingWsIndex = -1
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (/\s/.test(ch)) {
      if (normalized.length > 0 && pendingWsIndex < 0) pendingWsIndex = baseOffset + i
      continue
    }
    if (pendingWsIndex >= 0) {
      normalized += ' '
      map.push(pendingWsIndex)
      pendingWsIndex = -1
    }
    normalized += ch
    map.push(baseOffset + i)
  }
  return { normalized, map }
}

function splitPlainTextToBlocks(raw: string): ArticleTextBlock[] {
  const blocks: ArticleTextBlock[] = []
  const re = /\n\s*\n/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const slice = raw.slice(last, m.index)
    if (slice.trim()) blocks.push({ start: last, end: m.index, raw: slice })
    last = m.index + m[0].length
  }
  const tail = raw.slice(last)
  if (tail.trim()) blocks.push({ start: last, end: raw.length, raw: tail })
  return blocks
}

function nearestBlockAncestor(node: Node, rootEl: HTMLElement): Element | null {
  let cur: Node | null = node.parentNode
  while (cur && cur !== rootEl) {
    if (cur.nodeType === 1 && BLOCK_TAGS.has((cur as Element).tagName)) {
      return cur as Element
    }
    cur = cur.parentNode
  }
  return rootEl
}

function brBetween(a: Node, b: Node, container: Node): boolean {
  // Fast check: only inspect when a <br> exists under the shared container.
  if (!(container instanceof Element) || !container.querySelector('br')) return false
  const range = document.createRange()
  try {
    range.setStartAfter(a)
    range.setEndBefore(b)
    const frag = range.cloneContents()
    return Boolean(frag.querySelector('br'))
  } catch {
    return false
  }
}

function splitLongNormRange(
  normalized: string,
  start: number,
  end: number,
  maxChars: number,
): Array<{ normStart: number; normEnd: number }> {
  const out: Array<{ normStart: number; normEnd: number }> = []
  let cur = start
  while (cur < end) {
    while (cur < end && normalized[cur] === ' ') cur++
    if (cur >= end) break
    if (end - cur <= maxChars) {
      out.push({ normStart: cur, normEnd: end })
      break
    }
    const windowEnd = cur + maxChars
    // Prefer splitting after a clause boundary (; — : ,) in the second half of the budget
    let splitAt = -1
    const minClause = cur + Math.floor(maxChars * 0.4)
    for (let j = windowEnd; j >= minClause; j--) {
      if (normalized[j] === ' ' && j > cur && /[;,—–:]/.test(normalized[j - 1])) {
        splitAt = j
        break
      }
    }
    if (splitAt < 0) {
      // Otherwise split on the last space within budget
      for (let j = windowEnd; j > cur; j--) {
        if (normalized[j] === ' ') {
          splitAt = j
          break
        }
      }
    }
    if (splitAt <= cur) {
      // Unbreakable token: hard-split at maxChars
      splitAt = windowEnd
      out.push({ normStart: cur, normEnd: splitAt })
      cur = splitAt
    } else {
      out.push({ normStart: cur, normEnd: splitAt })
      cur = splitAt + 1
    }
  }
  return out
}

/** Hard-split an over-long sentence on word boundaries, mid-word if a single
 *  "word" (a URL, say) exceeds the budget on its own. */
function splitLongSentence(sentence: string, maxChars: number): string[] {
  if (sentence.length <= maxChars) return [sentence]
  const pieces: string[] = []
  let current = ''
  for (const word of sentence.split(' ')) {
    if (word.length > maxChars) {
      if (current) { pieces.push(current); current = '' }
      for (let i = 0; i < word.length; i += maxChars) pieces.push(word.slice(i, i + maxChars))
      continue
    }
    if (!current) current = word
    else if (current.length + 1 + word.length <= maxChars) current += ' ' + word
    else { pieces.push(current); current = word }
  }
  if (current) pieces.push(current)
  return pieces
}
