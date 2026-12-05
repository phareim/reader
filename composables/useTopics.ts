import {
  TOPIC_DEFAULTS,
  selectFeaturedTopics,
  type TopicSummary,
} from '~/utils/topics'

let topicsInflight: Promise<void> | null = null

function readPinnedFromStorage(): string[] {
  if (!import.meta.client) return []
  try {
    const raw = window.localStorage.getItem(TOPIC_DEFAULTS.PINNED_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
  } catch {
    return []
  }
}

function writePinnedToStorage(slugs: string[]) {
  if (!import.meta.client) return
  try {
    window.localStorage.setItem(TOPIC_DEFAULTS.PINNED_STORAGE_KEY, JSON.stringify(slugs))
  } catch {
    // ignore private-mode quota errors
  }
}

/**
 * Shared dynamic topics state across the Deck TopicBar, Sidebar, and Command Palette.
 *
 * Fetches once per session (`ensureTopics`) and updates counts optimistically
 * when the reader marks articles read so swiping stays zero-latency.
 */
export const useTopics = () => {
  const topics = useState<TopicSummary[]>('readerTopics', () => [])
  const topicsLoaded = useState<boolean>('readerTopicsLoaded', () => false)
  const loading = useState<boolean>('readerTopicsLoading', () => false)
  const pinnedSlugs = useState<string[]>('readerPinnedTopics', () => [])
  const pinnedHydrated = useState<boolean>('readerPinnedTopicsHydrated', () => false)

  if (import.meta.client && !pinnedHydrated.value) {
    pinnedSlugs.value = readPinnedFromStorage()
    pinnedHydrated.value = true
  }

  const fetchTopics = async () => {
    if (topicsInflight) return topicsInflight
    loading.value = true

    topicsInflight = (async () => {
      try {
        const res = await $fetch<{ topics: TopicSummary[] }>('/api/topics')
        topics.value = res.topics || []
        topicsLoaded.value = true
      } catch (err) {
        console.error('Error fetching topics:', err)
      } finally {
        loading.value = false
        topicsInflight = null
      }
    })()
    return topicsInflight
  }

  const ensureTopics = async () => {
    if (topicsLoaded.value) return
    return fetchTopics()
  }

  const isPinned = (slug: string) => {
    const key = slug.toLowerCase()
    return pinnedSlugs.value.some((s) => s.toLowerCase() === key)
  }

  const togglePin = (slug: string) => {
    const key = slug.toLowerCase()
    const next = isPinned(slug)
      ? pinnedSlugs.value.filter((s) => s.toLowerCase() !== key)
      : [...pinnedSlugs.value, slug]
    pinnedSlugs.value = next
    writePinnedToStorage(next)
  }

  const getSelection = (activeSlug?: string | null, limit: number = TOPIC_DEFAULTS.FEATURED_LIMIT) =>
    selectFeaturedTopics(topics.value, {
      pinned: pinnedSlugs.value,
      activeSlug,
      limit,
    })

  /** Optimistically adjust flowing counts for all tags attached to a feed. */
  const adjustTopicCounts = (tags: readonly string[] | undefined, delta: number) => {
    if (!tags || tags.length === 0 || !delta || topics.value.length === 0) return
    const tagSet = new Set(tags.map((t) => t.toLowerCase()))
    let changed = false
    const next = topics.value.map((t) => {
      if (!tagSet.has(t.slug.toLowerCase())) return t
      changed = true
      return {
        ...t,
        flowingCount: Math.max(0, t.flowingCount + delta),
      }
    })
    if (changed) topics.value = next
  }

  const resetTopics = () => {
    topics.value = []
    topicsLoaded.value = false
  }

  return {
    topics: readonly(topics),
    topicsLoaded: readonly(topicsLoaded),
    loading: readonly(loading),
    pinnedSlugs: readonly(pinnedSlugs),
    fetchTopics,
    ensureTopics,
    isPinned,
    togglePin,
    getSelection,
    adjustTopicCounts,
    resetTopics,
  }
}
