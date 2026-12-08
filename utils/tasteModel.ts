/**
 * Transparent, inspectable personal taste scorer for The Reader.
 *
 * Pure module (zero D1/R2/h3 imports) so Jest unit-tests every feature weight,
 * calibration curve, reason tag, and diversity pass directly.
 *
 * Design goals:
 * - Zero black-box mystery: every score is an explicit sum of regularized
 *   log-odds weights (feed, author, domain/SFL, tags, keywords/bigrams,
 *   cross-source convergence, deliberate capture, TypeSafe Jev blend, and
 *   manual user overrides), mapped onto a clean 0..100 scale (50 = neutral).
 * - Learns continuously from Reader stars (GoodRead), highlights, saves,
 *   elevates, deep reads, skips, fades, AND SFL saves (for personal accounts).
 * - Generates 1–3 concise, human-readable "why this surfaced" reason tags
 *   directly from the exact contributions that lifted the article.
 */

import type { AlsoInSource, TasteReason } from '~/types'
import { stripHtml } from '~/utils/cardData'
import { extractYouTubeVideoId } from '~/utils/youtube'

export const TASTE_DEFAULTS = {
  /** Default morning-feed cutoff on the 0..100 taste scale. */
  MORNING_THRESHOLD: 52,
  /** Preset morning thresholds exposed on /taste. */
  PRESETS: [
    { id: 'relaxed', label: 'Relaxed', threshold: 42 },
    { id: 'balanced', label: 'Balanced', threshold: 52 },
    { id: 'focused', label: 'Focused', threshold: 62 },
  ] as const,
  /** Model schema version for safe forward upgrades. */
  MODEL_VERSION: 1,
  /** Engagement recency half-life in days (recent reads count more, old stars never vanish). */
  SIGNAL_HALF_LIFE_DAYS: 180,
  /** Minimum recency weight floor so timeless favorites always stay represented. */
  SIGNAL_MIN_DECAY: 0.35,
  /** Maximum consecutive cards from a single feed in diversified morning ordering. */
  MAX_CONSECUTIVE_PER_FEED: 2,
} as const

// Stopwords across English + Norwegian + RSS/web boilerplate so learned
// keywords stay topical and meaningful when displayed in "why this surfaced".
const STOPWORDS = new Set([
  // English
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'all', 'can', 'will',
  'about', 'into', 'out', 'more', 'one', 'two', 'new', 'how', 'why', 'what',
  'when', 'where', 'who', 'which', 'their', 'they', 'them', 'there', 'here',
  'just', 'like', 'than', 'then', 'also', 'been', 'being', 'over', 'some',
  'could', 'would', 'should', 'other', 'only', 'after', 'before', 'first',
  'last', 'most', 'very', 'much', 'many', 'make', 'made', 'making', 'get',
  'gets', 'got', 'back', 'even', 'still', 'well', 'way', 'now', 'our', 'its',
  'his', 'her', 'she', 'him', 'via', 'per', 'may', 'might', 'must', 'does',
  'did', 'done', 'doing', 'use', 'used', 'using', 'really', 'going', 'think',
  'know', 'want', 'need', 'take', 'come', 'look', 'see', 'say', 'says', 'said',
  'time', 'year', 'years', 'day', 'days', 'week', 'weeks', 'month', 'today',
  'thing', 'things', 'good', 'best', 'better', 'great', 'long', 'part', 'next',
  'every', 'each', 'those', 'these', 'while', 'under', 'between', 'through',
  'without', 'around', 'against', 'during', 'another', 'because', 'actually',
  'don', 'doesn', 'didn', 'isn', 'aren', 'wasn', 'won', 'can\'t', 'it\'s',
  // Norwegian
  'det', 'som', 'med', 'til', 'for', 'har', 'ikke', 'fra', 'den', 'kan',
  'vil', 'skal', 'var', 'ble', 'blir', 'være', 'men', 'eller', 'også', 'etter',
  'over', 'under', 'alle', 'bare', 'mer', 'mest', 'nye', 'nytt', 'her', 'der',
  'når', 'hva', 'hvordan', 'hvorfor', 'hvem', 'dette', 'disse', 'seg', 'sin',
  'sitt', 'sine', 'hans', 'hennes', 'vår', 'vårt', 'våre', 'dem', 'deg', 'meg',
  'oss', 'inn', 'opp', 'ned', 'mot', 'ved', 'hos', 'blant', 'mellom', 'gjennom',
  'uten', 'før', 'siden', 'fordi', 'slik', 'veldig', 'mye', 'mange', 'flere',
  'andre', 'annen', 'annet', 'første', 'siste', 'hele', 'selv', 'noe', 'noen',
  'ingenting', 'dag', 'år', 'uke', 'måned', 'tid', 'gang', 'måte', 'ting',
  // Web / RSS boilerplate
  'http', 'https', 'www', 'com', 'org', 'net', 'html', 'php', 'utm',
  'read', 'article', 'post', 'blog', 'news', 'story', 'link', 'links',
  'video', 'watch', 'episode', 'podcast', 'issue', 'edition', 'newsletter',
  'subscribe', 'click', 'continue', 'reading', 'share', 'comment', 'comments',
  'image', 'photo', 'untitled', 'update', 'updated', 'announcing', 'introducing',
  'brief', 'digest', 'morning', 'roundup', 'weekly', 'daily', 'monthly',
  'list', 'everything', 'appeared', 'shows', 'makes', 'report', 'reports',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
])

// Platform/aggregator hosts whose domain alone does not identify an author or
// publication (individual newsletters/blogs on their own domains do).
const GENERIC_HOSTS = new Set([
  'x.com', 'twitter.com', 't.co', 'youtube.com', 'youtu.be', 'github.com',
  'reddit.com', 'news.ycombinator.com', 'bsky.app', 'threads.net',
  'linkedin.com', 'medium.com', 'substack.com', 'reader.phareim.no',
  'list-manage.com', 'mailchi.mp', 'tldrnewsletter.com', 'a.tldrnewsletter.com',
  'google.com', 'docs.google.com', 'drive.google.com', 'pbs.twimg.com',
  'substackcdn.com', 'bit.ly', 'tinyurl.com', 'archive.is', 'archive.ph',
])

export interface FeedWeightEntry {
  weight: number
  title: string
  engaged: number
  seen: number
  engageRate: number
}

export interface AuthorWeightEntry {
  weight: number
  label: string
  engaged: number
  seen: number
}

export interface DomainWeightEntry {
  weight: number
  sflCount: number
  readerCount: number
}

export interface TagWeightEntry {
  weight: number
  engaged: number
  seen: number
}

export interface KeywordWeightEntry {
  weight: number
  source: 'reader' | 'sfl' | 'both'
  pos: number
  neg: number
}

export interface TasteTrainingStats {
  stars: number
  highlights: number
  saves: number
  elevates: number
  deepReads: number
  sflSaves: number
  explicitSkips: number
  triageSkips: number
  faded: number
  totalExamples: number
}

export interface TasteOverrides {
  boostFeeds: number[]
  muteFeeds: number[]
  boostKeywords: string[]
  muteKeywords: string[]
}

export interface TasteModel {
  version: number
  trainedAt: string
  baseRate: number
  feeds: Record<string, FeedWeightEntry>
  authors: Record<string, AuthorWeightEntry>
  domains: Record<string, DomainWeightEntry>
  tags: Record<string, TagWeightEntry>
  keywords: Record<string, KeywordWeightEntry>
}

export interface TasteTrainingArticle {
  id: number
  feedId: number
  feedTitle: string
  title: string
  summary?: string | null
  author?: string | null
  url?: string | null
  urlNorm?: string | null
  tags?: string[]
  publishedAt?: string | null
  isRead: boolean
  readAt?: string | null
  readProgress: number
  restedAt?: string | null
  skippedAt?: string | null
  sflIdeaId?: string | null
  isStarredGoodRead: boolean
  isSaved: boolean
  highlightCount: number
  engagedAt?: string | null
}

export interface SflTrainingIdea {
  id: string
  type: string
  title?: string | null
  url?: string | null
  summary?: string | null
  body?: string | null
  createdAt?: number | string | null
  tags?: string[]
}

export interface ArticleScoringInput {
  feedId: number
  feedTitle: string
  feedKind?: string | null
  feedHalfLifeHours?: number | null
  title: string
  summary?: string | null
  author?: string | null
  url?: string | null
  source?: string | null
  tags?: string[]
  interest?: number | null
  alsoIn?: AlsoInSource[] | null
}

export interface TasteScoreContribution {
  component: string
  label: string
  detail?: string
  delta: number
}

export interface TasteScoreResult {
  score: number
  logit: number
  reasons: TasteReason[]
  breakdown: TasteScoreContribution[]
}

export function emptyOverrides(): TasteOverrides {
  return {
    boostFeeds: [],
    muteFeeds: [],
    boostKeywords: [],
    muteKeywords: [],
  }
}

export function normalizeOverrides(raw: unknown): TasteOverrides {
  const base = emptyOverrides()
  if (!raw || typeof raw !== 'object') return base
  const obj = raw as Record<string, unknown>

  const numList = (v: unknown): number[] =>
    Array.isArray(v)
      ? Array.from(new Set(v.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0)))
      : []

  const kwList = (v: unknown): string[] =>
    Array.isArray(v)
      ? Array.from(
          new Set(
            v
              .map((s) => String(s || '').trim().toLowerCase())
              .filter((s) => s.length >= 2 && s.length <= 48),
          ),
        )
      : []

  const boostFeeds = numList(obj.boostFeeds)
  const boostSet = new Set(boostFeeds)
  const muteFeeds = numList(obj.muteFeeds).filter((id) => !boostSet.has(id))

  const boostKeywords = kwList(obj.boostKeywords)
  const boostKwSet = new Set(boostKeywords)
  const muteKeywords = kwList(obj.muteKeywords).filter((k) => !boostKwSet.has(k))

  return { boostFeeds, muteFeeds, boostKeywords, muteKeywords }
}

/** Normalize an author string for feature keys. */
export function normalizeAuthorKey(author: string | null | undefined): string | null {
  if (!author) return null
  const cleaned = author
    .replace(/^by\s+/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length < 2 || cleaned.length > 80) return null
  if (/^[^\s]+@[^\s]+$/.test(cleaned)) return null
  const lower = cleaned.toLowerCase()
  if (lower === 'admin' || lower === 'staff' || lower === 'editor' || lower === 'unknown') return null
  return lower
}

/** Extract a clean publication host (without www./m./mobile.) for domain affinity. */
export function extractMeaningfulHost(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  let host = u.hostname.toLowerCase()
  host = host.replace(/^(?:www\.|m\.|mobile\.|amp\.)/, '')
  if (!host || !host.includes('.')) return null
  if (GENERIC_HOSTS.has(host)) return null
  // Mailchimp per-dc subdomains like us6.list-manage.com
  if (host.endsWith('.list-manage.com') || host.endsWith('.mailchi.mp')) return null
  return host
}

/**
 * Extract readable lowercase unigrams & high-signal bigrams from text.
 * Supports ASCII and Norwegian/European Unicode letters.
 */
export function extractKeywords(
  title: string | null | undefined,
  summary?: string | null,
): { terms: Map<string, number>; rawLower: string } {
  const cleanTitle = stripHtml(title || '')
  const cleanSummary = stripHtml(summary || '').slice(0, 600)
  const rawLower = `${cleanTitle} ${cleanSummary}`.toLowerCase()

  const tokenize = (s: string): string[] => {
    const matches = s.toLowerCase().match(/[\p{L}][\p{L}\p{N}_-]{1,28}/gu) || []
    const out: string[] = []
    for (const raw of matches) {
      const tok = raw.replace(/^[-_]+|[-_]+$/g, '')
      if (tok.length < 2) continue
      if (tok.length === 2 && !['ai', 'ml', 'ux', 'ui', 'eu', 'os', 'db', 'go'].includes(tok)) continue
      if (/^\d+$/.test(tok)) continue
      if (STOPWORDS.has(tok)) continue
      out.push(tok)
    }
    return out
  }

  const terms = new Map<string, number>()
  const addTokens = (tokens: string[], weight: number) => {
    const seen = new Set<string>()
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (!seen.has(tok)) {
        seen.add(tok)
        terms.set(tok, (terms.get(tok) || 0) + weight)
      }
      // Bigrams from title (keeps phrases like "ai safety", "agentic engineering", "claude code")
      if (weight >= 1.5 && i + 1 < tokens.length) {
        const bi = `${tok} ${tokens[i + 1]}`
        if (!seen.has(bi)) {
          seen.add(bi)
          terms.set(bi, (terms.get(bi) || 0) + weight * 0.85)
        }
      }
    }
  }

  addTokens(tokenize(cleanTitle), 2.0)
  addTokens(tokenize(cleanSummary), 1.0)

  return { terms, rawLower }
}

function recencyDecay(timestamp: string | number | null | undefined, nowMs: number): number {
  if (timestamp == null) return 0.7
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp)
  if (Number.isNaN(ms)) return 0.7
  const ageDays = Math.max(0, (nowMs - ms) / 86_400_000)
  const decayed = Math.pow(0.5, ageDays / TASTE_DEFAULTS.SIGNAL_HALF_LIFE_DAYS)
  return Math.max(TASTE_DEFAULTS.SIGNAL_MIN_DECAY, decayed)
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

/**
 * Bayesian-smoothed log-odds affinity relative to the user's global base rate.
 * When `pos + neg` is small, shrinks smoothly toward 0 (neutral).
 */
function smoothedLogOdds(pos: number, neg: number, baseRate: number, priorStrength: number): number {
  const safeBase = clamp(baseRate, 0.04, 0.5)
  const alpha = safeBase * priorStrength
  const beta = (1 - safeBase) * priorStrength
  const p = (pos + alpha) / (pos + neg + alpha + beta)
  const odds = Math.log(p / (1 - p))
  const baseOdds = Math.log(safeBase / (1 - safeBase))
  return odds - baseOdds
}

/**
 * Train a transparent personal TasteModel from Reader history + SFL saves.
 */
export function trainPersonalTasteModel(
  articles: readonly TasteTrainingArticle[],
  sflIdeas: readonly SflTrainingIdea[] = [],
  opts: { nowMs?: number } = {},
): { model: TasteModel; stats: TasteTrainingStats } {
  const nowMs = opts.nowMs ?? Date.now()

  const stats: TasteTrainingStats = {
    stars: 0,
    highlights: 0,
    saves: 0,
    elevates: 0,
    deepReads: 0,
    sflSaves: 0,
    explicitSkips: 0,
    triageSkips: 0,
    faded: 0,
    totalExamples: 0,
  }

  const feedAcc = new Map<number, { title: string; pos: number; neg: number; engaged: number; seen: number }>()
  const authorAcc = new Map<string, { label: string; pos: number; neg: number; engaged: number; seen: number }>()
  const domainAcc = new Map<string, { pos: number; neg: number; sflCount: number; readerCount: number }>()
  const tagAcc = new Map<string, { pos: number; neg: number; engaged: number; seen: number }>()
  const kwAcc = new Map<string, { pos: number; neg: number; sflPos: number; readerPos: number; df: number }>()

  let totalPos = 0
  let totalNeg = 0

  for (const a of articles) {
    let posSignal = 0
    if (a.isStarredGoodRead) {
      stats.stars++
      posSignal += 4.0
    }
    if (a.highlightCount > 0) {
      stats.highlights += a.highlightCount
      posSignal += Math.min(5.0, 3.0 + a.highlightCount * 0.5)
    }
    if (a.sflIdeaId) {
      stats.elevates++
      posSignal += 4.0
    }
    if (a.isSaved) {
      stats.saves++
      posSignal += 3.0
    }
    if (a.readProgress >= 0.45) {
      stats.deepReads++
      posSignal += 1.8
    } else if (a.readProgress >= 0.25) {
      stats.deepReads++
      posSignal += 1.0
    }

    let negSignal = 0
    if (posSignal === 0) {
      if (a.skippedAt) {
        stats.explicitSkips++
        negSignal = 1.5
      } else if (a.isRead && a.readAt && a.readProgress < 0.15) {
        stats.triageSkips++
        negSignal = 0.9
      } else if (a.restedAt) {
        stats.faded++
        negSignal = 0.25
      } else {
        continue
      }
    }

    stats.totalExamples++
    const decay = recencyDecay(a.engagedAt || a.readAt || a.skippedAt || a.publishedAt, nowMs)
    const pos = posSignal > 0 ? Math.min(6.0, posSignal) * decay : 0
    const neg = negSignal > 0 ? negSignal * decay : 0

    totalPos += pos
    totalNeg += neg

    // 1. Feed
    let f = feedAcc.get(a.feedId)
    if (!f) {
      f = { title: a.feedTitle, pos: 0, neg: 0, engaged: 0, seen: 0 }
      feedAcc.set(a.feedId, f)
    }
    f.pos += pos
    f.neg += neg
    f.seen++
    if (pos > 0) f.engaged++

    // 2. Author
    const authorKey = normalizeAuthorKey(a.author)
    if (authorKey) {
      let au = authorAcc.get(authorKey)
      if (!au) {
        au = { label: (a.author || '').trim(), pos: 0, neg: 0, engaged: 0, seen: 0 }
        authorAcc.set(authorKey, au)
      }
      au.pos += pos
      au.neg += neg
      au.seen++
      if (pos > 0) au.engaged++
    }

    // 3. Domain
    const host = extractMeaningfulHost(a.url)
    if (host) {
      let dm = domainAcc.get(host)
      if (!dm) {
        dm = { pos: 0, neg: 0, sflCount: 0, readerCount: 0 }
        domainAcc.set(host, dm)
      }
      dm.pos += pos
      dm.neg += neg
      if (pos > 0) dm.readerCount++
    }

    // 4. Feed tags
    for (const rawTag of a.tags || []) {
      const tag = rawTag.trim().toLowerCase()
      if (!tag) continue
      let tg = tagAcc.get(tag)
      if (!tg) {
        tg = { pos: 0, neg: 0, engaged: 0, seen: 0 }
        tagAcc.set(tag, tg)
      }
      tg.pos += pos
      tg.neg += neg
      tg.seen++
      if (pos > 0) tg.engaged++
    }

    // 5. Keywords & bigrams
    const { terms } = extractKeywords(a.title, a.summary)
    for (const [term, tf] of terms.entries()) {
      let kw = kwAcc.get(term)
      if (!kw) {
        kw = { pos: 0, neg: 0, sflPos: 0, readerPos: 0, df: 0 }
        kwAcc.set(term, kw)
      }
      const scale = Math.min(2.0, tf) / 2.0
      if (pos > 0) {
        kw.pos += pos * scale
        kw.readerPos += pos * scale
      } else if (neg > 0) {
        kw.neg += neg * scale
      }
      kw.df++
    }
  }

  // 6. SFL saves — strong external signal of what the user actively keeps
  for (const idea of sflIdeas) {
    // Skip automated machine digests (`ai-news`) and bare tag rows
    if (idea.type === 'tag' || idea.type === 'meta') continue
    const lowerTags = (idea.tags || []).map((t) => t.toLowerCase())
    if (lowerTags.includes('ai-news')) continue

    const title = (idea.title || '').trim()
    const summary = (idea.summary || idea.body || '').trim()
    const url = (idea.url || '').trim()
    if (!title && !url && !summary) continue
    // Ignore bare image-URL bookmarks with no real editorial title
    if (!summary && /^https?:\/\/.*\.(?:png|jpe?g|gif|webp|svg)(?:\?|$)/i.test(title)) continue

    stats.sflSaves++
    stats.totalExamples++

    const decay = recencyDecay(idea.createdAt ?? null, nowMs)
    const sflWeight = (idea.type === 'quote' ? 2.6 : 2.2) * decay
    totalPos += sflWeight

    const host = extractMeaningfulHost(url)
    if (host) {
      let dm = domainAcc.get(host)
      if (!dm) {
        dm = { pos: 0, neg: 0, sflCount: 0, readerCount: 0 }
        domainAcc.set(host, dm)
      }
      dm.pos += sflWeight
      dm.sflCount++
    }

    // Don't tokenize raw URLs as titles
    const safeTitle = /^https?:\/\//i.test(title) ? '' : title
    const { terms } = extractKeywords(safeTitle, summary)
    for (const [term, tf] of terms.entries()) {
      let kw = kwAcc.get(term)
      if (!kw) {
        kw = { pos: 0, neg: 0, sflPos: 0, readerPos: 0, df: 0 }
        kwAcc.set(term, kw)
      }
      const scale = Math.min(2.0, tf) / 2.0
      kw.pos += sflWeight * scale
      kw.sflPos += sflWeight * scale
      kw.df++
    }
  }

  const baseRate = totalPos + totalNeg > 0 ? clamp(totalPos / (totalPos + totalNeg), 0.05, 0.45) : 0.18

  // Build compact feed weight map
  const feeds: Record<string, FeedWeightEntry> = {}
  for (const [feedId, acc] of feedAcc.entries()) {
    const raw = smoothedLogOdds(acc.pos, acc.neg, baseRate, 8)
    const weight = round3(clamp(raw * 0.55, -0.95, 1.15))
    feeds[String(feedId)] = {
      weight,
      title: acc.title,
      engaged: acc.engaged,
      seen: acc.seen,
      engageRate: acc.seen > 0 ? Math.round((acc.engaged / acc.seen) * 1000) / 1000 : 0,
    }
  }

  // Build top authors (require at least 1 positive engagement or 4 negative skips)
  const authorEntries: Array<[string, AuthorWeightEntry]> = []
  for (const [key, acc] of authorAcc.entries()) {
    if (acc.engaged === 0 && acc.seen < 4) continue
    const raw = smoothedLogOdds(acc.pos, acc.neg, baseRate, 5)
    const weight = round3(clamp(raw * 0.55, -0.55, 0.9))
    if (Math.abs(weight) < 0.08) continue
    authorEntries.push([key, { weight, label: acc.label, engaged: acc.engaged, seen: acc.seen }])
  }
  authorEntries.sort((a, b) => Math.abs(b[1].weight) - Math.abs(a[1].weight))
  const authors = Object.fromEntries(authorEntries.slice(0, 80))

  // Build top domains (SFL saves or Reader engagements)
  const domainEntries: Array<[string, DomainWeightEntry]> = []
  for (const [host, acc] of domainAcc.entries()) {
    if (acc.sflCount === 0 && acc.readerCount === 0 && acc.neg < 3) continue
    const raw = smoothedLogOdds(acc.pos, acc.neg, baseRate, 4)
    const sflBonus = acc.sflCount >= 2 ? 0.2 : acc.sflCount === 1 ? 0.1 : 0
    const weight = round3(clamp(raw * 0.5 + sflBonus, -0.45, 0.95))
    if (Math.abs(weight) < 0.08) continue
    domainEntries.push([host, { weight, sflCount: acc.sflCount, readerCount: acc.readerCount }])
  }
  domainEntries.sort((a, b) => Math.abs(b[1].weight) - Math.abs(a[1].weight))
  const domains = Object.fromEntries(domainEntries.slice(0, 120))

  // Build tag weights
  const tags: Record<string, TagWeightEntry> = {}
  for (const [tag, acc] of tagAcc.entries()) {
    const raw = smoothedLogOdds(acc.pos, acc.neg, baseRate, 8)
    const weight = round3(clamp(raw * 0.4, -0.45, 0.65))
    if (Math.abs(weight) < 0.05) continue
    tags[tag] = { weight, engaged: acc.engaged, seen: acc.seen }
  }

  // Build top positive + negative keywords (min df >= 2, compact JSON)
  const posKeywords: Array<[string, KeywordWeightEntry]> = []
  const negKeywords: Array<[string, KeywordWeightEntry]> = []
  for (const [term, acc] of kwAcc.entries()) {
    if (acc.df < 2) continue
    const raw = smoothedLogOdds(acc.pos, acc.neg, baseRate, 6)
    const weight = round3(clamp(raw * 0.48, -0.75, 0.95))
    if (Math.abs(weight) < 0.1) continue
    const source: KeywordWeightEntry['source'] =
      acc.sflPos > 0 && acc.readerPos > 0 ? 'both' : acc.sflPos > 0 ? 'sfl' : 'reader'
    const entry: KeywordWeightEntry = {
      weight,
      source,
      pos: Math.round(acc.pos * 10) / 10,
      neg: Math.round(acc.neg * 10) / 10,
    }
    if (weight > 0) posKeywords.push([term, entry])
    else negKeywords.push([term, entry])
  }
  posKeywords.sort((a, b) => b[1].weight - a[1].weight)
  negKeywords.sort((a, b) => a[1].weight - b[1].weight)
  const keywords = Object.fromEntries([
    ...posKeywords.slice(0, 140),
    ...negKeywords.slice(0, 80),
  ])

  const model: TasteModel = {
    version: TASTE_DEFAULTS.MODEL_VERSION,
    trainedAt: new Date(nowMs).toISOString(),
    baseRate: round3(baseRate),
    feeds,
    authors,
    domains,
    tags,
    keywords,
  }

  return { model, stats }
}

/**
 * Score one article transparently against a trained TasteModel + user overrides.
 * Returns a calibrated 0..100 score, raw logit, full breakdown, and 1–3 concise
 * "why this surfaced" reason tags.
 */
export function scoreArticleWithTaste(
  article: ArticleScoringInput,
  model: TasteModel | null | undefined,
  rawOverrides?: TasteOverrides | null,
): TasteScoreResult {
  const overrides = normalizeOverrides(rawOverrides)
  const breakdown: TasteScoreContribution[] = []
  const candidateReasons: TasteReason[] = []

  let logit = 0

  const addContribution = (
    component: string,
    delta: number,
    label: string,
    detail?: string,
  ) => {
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.01) return
    const rounded = round3(delta)
    logit += rounded
    breakdown.push({ component, label, detail, delta: rounded })
  }

  const { terms, rawLower } = extractKeywords(article.title, article.summary)

  // 1. Manual user overrides (always highest transparency)
  if (overrides.boostFeeds.includes(article.feedId)) {
    addContribution('user_boost', 0.9, 'Boosted feed', `You boosted ${article.feedTitle}`)
    candidateReasons.push({
      code: 'user_boost',
      label: 'Boosted feed',
      detail: `Pinned boost on ${article.feedTitle}`,
      impact: 0.9,
    })
  } else if (overrides.muteFeeds.includes(article.feedId)) {
    addContribution('user_mute', -1.4, 'Muted feed', `You muted ${article.feedTitle}`)
    candidateReasons.push({
      code: 'user_mute',
      label: 'Muted feed',
      detail: `Muted ${article.feedTitle} in Taste settings`,
      impact: -1.4,
    })
  }

  const matchedBoostKws = overrides.boostKeywords.filter((kw) => terms.has(kw) || rawLower.includes(kw))
  if (matchedBoostKws.length > 0) {
    const delta = Math.min(1.1, 0.75 + (matchedBoostKws.length - 1) * 0.25)
    const shown = matchedBoostKws.slice(0, 2).join(' · ')
    addContribution('user_boost_kw', delta, `Boosted: ${shown}`, 'Matches your boosted topic')
    candidateReasons.push({
      code: 'user_boost',
      label: `Boosted: ${shown}`,
      detail: 'Matches your boosted topic in Taste settings',
      impact: delta,
    })
  }

  const matchedMuteKws = overrides.muteKeywords.filter((kw) => terms.has(kw) || rawLower.includes(kw))
  if (matchedMuteKws.length > 0) {
    const delta = -Math.min(1.6, 1.15 + (matchedMuteKws.length - 1) * 0.3)
    const shown = matchedMuteKws.slice(0, 2).join(' · ')
    addContribution('user_mute_kw', delta, `Muted: ${shown}`, 'Matches a muted keyword')
    candidateReasons.push({
      code: 'user_mute',
      label: `Muted: ${shown}`,
      detail: 'Matches a muted keyword in Taste settings',
      impact: delta,
    })
  }

  // 2. Cross-source convergence (strongest organic signal!)
  const alsoIn = Array.isArray(article.alsoIn) ? article.alsoIn : []
  if (alsoIn.length > 0) {
    const totalSources = alsoIn.length + 1
    const delta = totalSources >= 3 ? 0.85 : 0.55
    const otherNames = Array.from(new Set(alsoIn.map((s) => s.feedTitle).filter(Boolean))).slice(0, 2)
    const detail = otherNames.length ? `Also via ${otherNames.join(', ')}` : `Seen across ${totalSources} sources`
    addContribution('cross_source', delta, `In ${totalSources} sources`, detail)
    candidateReasons.push({
      code: 'cross_source',
      label: otherNames.length === 1 ? `Also in ${otherNames[0]}` : `In ${totalSources} sources`,
      detail,
      impact: delta,
    })
  }

  // 3. Learned model signals
  if (model) {
    // 3a. Feed affinity
    const feedW = model.feeds[String(article.feedId)]
    if (feedW && Math.abs(feedW.weight) >= 0.08) {
      const pct = Math.round(feedW.engageRate * 100)
      addContribution(
        'feed',
        feedW.weight,
        feedW.weight > 0 ? 'Favorite feed' : 'Often skipped feed',
        feedW.engaged > 0
          ? `${feedW.engaged} saved/read deeply out of ${feedW.seen} (${pct}%)`
          : `0 engagements in ${feedW.seen} recent items`,
      )
      if (feedW.weight >= 0.2 && feedW.engaged >= 1) {
        candidateReasons.push({
          code: 'feed_favorite',
          label: 'Favorite feed',
          detail: `High engagement on ${article.feedTitle} (${pct}%)`,
          impact: feedW.weight,
        })
      } else if (feedW.weight <= -0.35 && feedW.seen >= 10) {
        candidateReasons.push({
          code: 'feed_low',
          label: 'Low-hit feed',
          detail: `Rarely opened from ${article.feedTitle}`,
          impact: feedW.weight,
        })
      }
    }

    // 3b. Author affinity
    const authorKey = normalizeAuthorKey(article.author)
    const authorW = authorKey ? model.authors[authorKey] : undefined
    if (authorW && Math.abs(authorW.weight) >= 0.1) {
      addContribution(
        'author',
        authorW.weight,
        `Author: ${authorW.label}`,
        `${authorW.engaged} engaged out of ${authorW.seen}`,
      )
      if (authorW.weight >= 0.22) {
        candidateReasons.push({
          code: 'author_match',
          label: `By ${authorW.label}`,
          detail: `Author you star or save`,
          impact: authorW.weight,
        })
      }
    }

    // 3c. Domain / SFL domain affinity
    const host = extractMeaningfulHost(article.url)
    const domainW = host ? model.domains[host] : undefined
    if (domainW && Math.abs(domainW.weight) >= 0.1) {
      const fromSfl = domainW.sflCount > 0
      addContribution(
        fromSfl ? 'sfl_domain' : 'domain',
        domainW.weight,
        fromSfl ? `Saved in SFL (${host})` : `Domain: ${host}`,
        fromSfl
          ? `Saved ${domainW.sflCount}× in SFL`
          : `Engaged ${domainW.readerCount}× in Reader`,
      )
      if (fromSfl && domainW.weight >= 0.2) {
        candidateReasons.push({
          code: 'sfl_domain',
          label: 'Saved in SFL',
          detail: `You save ${host} in SFL`,
          impact: domainW.weight,
        })
      }
    }

    // 3d. Tag affinity (average across feed tags, bounded)
    const matchedTagEntries = (article.tags || [])
      .map((t) => ({ name: t.trim(), entry: model.tags[t.trim().toLowerCase()] }))
      .filter((x): x is { name: string; entry: TagWeightEntry } => Boolean(x.entry))
    if (matchedTagEntries.length > 0) {
      const avgTagW = clamp(
        matchedTagEntries.reduce((sum, t) => sum + t.entry.weight, 0) / matchedTagEntries.length,
        -0.4,
        0.55,
      )
      if (Math.abs(avgTagW) >= 0.08) {
        const bestTag = [...matchedTagEntries].sort((a, b) => b.entry.weight - a.entry.weight)[0]
        addContribution('tag', avgTagW, `Topic: ${bestTag.name}`, 'From your feed topic history')
        if (avgTagW >= 0.22 && bestTag.entry.weight >= 0.22) {
          candidateReasons.push({
            code: 'topic_match',
            label: `Topic · ${bestTag.name}`,
            detail: `Strong reading history in ${bestTag.name}`,
            impact: avgTagW,
          })
        }
      }
    }

    // 3e. Keyword & SFL theme matches (top contributors, capped to prevent spam)
    const matchedPos: Array<{ term: string; entry: KeywordWeightEntry; contrib: number }> = []
    const matchedNeg: Array<{ term: string; entry: KeywordWeightEntry; contrib: number }> = []
    for (const [term, tf] of terms.entries()) {
      const kw = model.keywords[term]
      if (!kw) continue
      const contrib = kw.weight * (tf >= 1.7 ? 1.0 : 0.65)
      if (contrib > 0) matchedPos.push({ term, entry: kw, contrib })
      else if (contrib < 0) matchedNeg.push({ term, entry: kw, contrib })
    }
    matchedPos.sort((a, b) => b.contrib - a.contrib)
    matchedNeg.sort((a, b) => a.contrib - b.contrib)

    const topPos = matchedPos.slice(0, 4)
    const topNeg = matchedNeg.slice(0, 3)

    if (topPos.length > 0) {
      // Diminishing sum so 1 strong match + 2 supporting matches lift cleanly without saturation
      const posSum = clamp(
        topPos.reduce((s, item, idx) => s + item.contrib * Math.pow(0.72, idx), 0),
        0,
        1.1,
      )
      const labels = topPos.slice(0, 2).map((m) => m.term)
      const hasSfl = topPos.some((m) => m.entry.source === 'sfl' || m.entry.source === 'both')
      addContribution(
        hasSfl ? 'sfl_topic' : 'keyword',
        posSum,
        hasSfl ? `SFL theme: ${labels.join(' · ')}` : `Matches: ${labels.join(' · ')}`,
        `Keywords: ${topPos.map((m) => m.term).join(', ')}`,
      )
      if (posSum >= 0.24) {
        candidateReasons.push({
          code: hasSfl ? 'sfl_topic' : 'topic_match',
          label: hasSfl ? `SFL theme · ${labels[0]}` : `Matches ${labels.join(' · ')}`,
          detail: hasSfl
            ? `Matches your SFL saves (${topPos.map((m) => m.term).join(', ')})`
            : `Matches your starred & highlighted topics (${topPos.map((m) => m.term).join(', ')})`,
          impact: posSum,
        })
      }
    }

    if (topNeg.length > 0) {
      const negSum = clamp(
        topNeg.reduce((s, item, idx) => s + item.contrib * Math.pow(0.75, idx), 0),
        -0.8,
        0,
      )
      const labels = topNeg.slice(0, 2).map((m) => m.term)
      addContribution(
        'keyword_neg',
        negSum,
        `Often skipped: ${labels.join(' · ')}`,
        'Terms you usually skip',
      )
    }
  }

  // 4. Capture origin & format signals (newsletter / YouTube / deliberate bookmark)
  const isVideo = Boolean(extractYouTubeVideoId(article.url))
  const isEmail = article.source === 'email'
  const isDirectFound =
    article.feedKind === 'found' ||
    Boolean(article.source && ['x-bookmark', 'bluesky', 'reddit', 'hn-favorite', 'github-star', 'inbox', 'sleeper-articles', 'email'].includes(article.source))

  if (isEmail) {
    addContribution('direct_capture', 0.32, 'Newsletter', 'Delivered to your Reader email')
    candidateReasons.push({
      code: 'newsletter',
      label: 'Newsletter',
      detail: 'Captured via Reader email',
      impact: 0.32,
    })
  } else if (isDirectFound) {
    const labelMap: Record<string, string> = {
      'x-bookmark': 'X bookmark',
      bluesky: 'Bluesky save',
      reddit: 'Reddit save',
      'hn-favorite': 'HN favorite',
      'github-star': 'GitHub star',
      inbox: 'Saved via inbox',
      'sleeper-articles': 'Shared link',
    }
    const lbl = (article.source && labelMap[article.source]) || 'Saved to Found'
    addContribution('direct_capture', 0.38, lbl, 'Deliberately captured item')
    candidateReasons.push({
      code: 'direct_capture',
      label: lbl,
      detail: 'You explicitly saved or bookmarked this',
      impact: 0.38,
    })
  }

  if (isVideo) {
    candidateReasons.push({
      code: 'video',
      label: 'YouTube',
      detail: 'Clean video capture',
      impact: 0.15,
    })
  }

  // 5. Slow-publishing gem bonus (feeds explicitly set to ∞ pace or ≥30d)
  if (article.feedKind !== 'found' && article.feedHalfLifeHours === -1) {
    addContribution('slow_gem', 0.2, 'Evergreen feed', 'Set to ∞ pace')
    candidateReasons.push({
      code: 'slow_gem',
      label: 'Evergreen feed',
      detail: 'Marked ∞ pace in Sources',
      impact: 0.2,
    })
  }

  // 6. TypeSafe Jev editorial blend (complementary when available)
  if (typeof article.interest === 'number' && Number.isFinite(article.interest)) {
    const jevDelta = clamp((article.interest - 1.0) * 0.48, -0.48, 0.48)
    if (Math.abs(jevDelta) >= 0.08) {
      addContribution(
        'jev',
        jevDelta,
        jevDelta > 0 ? 'Editorial fit' : 'Routine news',
        `Jev score ${article.interest.toFixed(2)}/2`,
      )
      if (article.interest >= 1.35) {
        candidateReasons.push({
          code: 'jev_high',
          label: 'High editorial fit',
          detail: `Strong depth signal (${article.interest.toFixed(1)}/2)`,
          impact: jevDelta,
        })
      }
    }
  }

  // Calibrated 0..100 score via smooth logistic curve (logit 0 -> 50)
  const rawScore = 100 / (1 + Math.exp(-1.15 * logit))
  const score = Math.round(clamp(rawScore, 0, 100) * 10) / 10

  // Pick up to 3 most informative reasons. Explicit user rules and cross-source
  // convergence ("Also in Daring Fireball") get a display priority boost so
  // they never get crowded out when feed + author + topic all also match.
  const reasonPriority = (r: TasteReason): number => {
    const base = Math.abs(r.impact)
    if (r.code === 'user_boost' || r.code === 'user_mute') return base + 0.5
    if (r.code === 'cross_source') return base + 0.45
    if (r.code === 'sfl_domain') return base + 0.15
    return base
  }
  const sortedReasons = [...candidateReasons].sort((a, b) => {
    if (score >= 45) {
      if ((a.impact >= 0) !== (b.impact >= 0)) return a.impact >= 0 ? -1 : 1
    }
    return reasonPriority(b) - reasonPriority(a)
  })
  const dedupedReasons: TasteReason[] = []
  const seenLabels = new Set<string>()
  for (const r of sortedReasons) {
    if (dedupedReasons.length >= 3) break
    const key = r.label.toLowerCase()
    if (seenLabels.has(key)) continue
    seenLabels.add(key)
    dedupedReasons.push({
      code: r.code,
      label: r.label,
      detail: r.detail,
      impact: round3(r.impact),
    })
  }

  return {
    score,
    logit: round3(logit),
    reasons: dedupedReasons,
    breakdown,
  }
}

export function parseTasteReasons(raw: string | null | undefined): TasteReason[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((r) => r && typeof r.label === 'string' && typeof r.code === 'string')
  } catch {
    return []
  }
}

export function parseAlsoIn(raw: string | null | undefined): AlsoInSource[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((s) => s && typeof s.feedTitle === 'string' && Number.isFinite(Number(s.feedId)))
  } catch {
    return []
  }
}

/**
 * Gently diversify a ranked list so no single high-volume feed occupies more
 * than `maxConsecutive` adjacent slots in the morning Deck/Grid. Preserves
 * relative order within every feed and keeps the top items near the top.
 */
export function diversifyFeedOrder<T extends { feedId: number }>(
  items: readonly T[],
  maxConsecutive: number = TASTE_DEFAULTS.MAX_CONSECUTIVE_PER_FEED,
): T[] {
  if (items.length <= maxConsecutive || maxConsecutive < 1) return [...items]
  const remaining = [...items]
  const out: T[] = []

  while (remaining.length > 0) {
    let blockedFeedId: number | null = null
    if (out.length >= maxConsecutive) {
      const tailFeed = out[out.length - 1].feedId
      let streak = 1
      for (let i = out.length - 2; i >= 0 && out[i].feedId === tailFeed; i--) streak++
      if (streak >= maxConsecutive) blockedFeedId = tailFeed
    }

    const pickIdx = blockedFeedId === null
      ? 0
      : remaining.findIndex((item) => item.feedId !== blockedFeedId)

    const idx = pickIdx >= 0 ? pickIdx : 0
    out.push(remaining.splice(idx, 1)[0])
  }

  return out
}
