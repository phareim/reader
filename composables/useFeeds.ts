import type { Feed } from '~/types'

export interface DiscoveredFeedOption {
  url: string
  title: string
  type: 'rss' | 'atom'
}

export interface DetectedArticle {
  title: string
  url: string
  description?: string | null
  author?: string | null
  content?: string | null
  imageUrl?: string | null
}

export type SmartAddResult =
  | { type: 'feed_added'; message: string; feed: { id: number; title: string; url: string }; articlesAdded: number }
  | { type: 'feed_exists'; message: string; feed: { id: number; title: string; url: string } }
  | { type: 'feeds_discovered'; message: string; feeds: DiscoveredFeedOption[] }
  | { type: 'article_detected'; message: string; article: DetectedArticle }
  | { type: 'unknown'; message: string; suggestion: { title: string; url: string } }

let feedsInflight: Promise<void> | null = null

export const useFeeds = () => {
  const feeds = useState<Feed[]>('feeds', () => [])
  const feedsLoaded = useState<boolean>('feedsLoaded', () => false)
  const selectedFeedId = useState<number | null>('selectedFeedId', () => null)
  const selectedTag = useState<string | null>('selectedTag', () => null)
  const loading = useState<boolean>('feedsLoading', () => false)
  const refreshing = useState<boolean>('feedsRefreshing', () => false)
  const error = useState<string | null>('feedsError', () => null)

  const selectedFeed = computed(() =>
    feeds.value.find(f => f.id === selectedFeedId.value)
  )

  const totalUnreadCount = computed(() =>
    feeds.value.reduce((sum, feed) => sum + feed.unreadCount, 0)
  )

  // Get all unique tags across all feeds
  const allTags = computed(() => {
    const tagSet = new Set<string>()
    feeds.value.forEach(feed => {
      feed.tags.forEach(tag => tagSet.add(tag))
    })
    return Array.from(tagSet).sort()
  })

  // Group feeds by tags
  const feedsByTag = computed(() => {
    const grouped: Record<string, Feed[]> = {}

    feeds.value.forEach(feed => {
      if (feed.tags.length === 0) {
        // Untagged feeds go to inbox
        if (!grouped['__inbox__']) {
          grouped['__inbox__'] = []
        }
        grouped['__inbox__'].push(feed)
      } else {
        // Add feed to each of its tags
        feed.tags.forEach(tag => {
          if (!grouped[tag]) {
            grouped[tag] = []
          }
          grouped[tag].push(feed)
        })
      }
    })

    return grouped
  })

  // Get feeds for currently selected tag
  const selectedTagFeeds = computed(() => {
    if (!selectedTag.value) return []
    return feedsByTag.value[selectedTag.value] || []
  })

  // Get feed IDs for currently selected tag
  const selectedTagFeedIds = computed(() => {
    return selectedTagFeeds.value.map(f => f.id)
  })

  const fetchFeeds = async () => {
    if (feedsInflight) return feedsInflight
    loading.value = true
    error.value = null

    feedsInflight = (async () => {
      try {
        const response = await $fetch<{ feeds: Feed[] }>('/api/feeds')
        feeds.value = response.feeds
        feedsLoaded.value = true
      } catch (err: any) {
        error.value = err.message || 'Failed to fetch feeds'
        console.error('Error fetching feeds:', err)
      } finally {
        loading.value = false
        feedsInflight = null
      }
    })()
    return feedsInflight
  }

  /** Fetch feeds once per session (reuses cached list on subsequent room visits). */
  const ensureFeeds = async () => {
    if (feedsLoaded.value) return
    return fetchFeeds()
  }

  /** Locally adjust a feed's unread counter without firing GET /api/feeds per swipe. */
  const adjustUnreadCount = (feedId: number | undefined, delta: number) => {
    if (feedId == null || !delta) return
    const idx = feeds.value.findIndex((f) => f.id === feedId)
    if (idx === -1) return
    const feed = feeds.value[idx]
    const next = Math.max(0, (feed.unreadCount || 0) + delta)
    feeds.value[idx] = { ...feed, unreadCount: next }
    if (typeof useTopics === 'function') {
      useTopics().adjustTopicCounts(feed.tags, delta)
    }
  }

  const resetFeeds = () => {
    feeds.value = []
    feedsLoaded.value = false
    selectedFeedId.value = null
    selectedTag.value = null
  }

  const addFeed = async (url: string) => {
    loading.value = true
    error.value = null

    try {
      const response = await $fetch<{ feed: any; articlesAdded: number }>('/api/feeds', {
        method: 'POST',
        body: { url }
      })

      // Refresh feeds to get updated unread counts
      await fetchFeeds()

      return response
    } catch (err: any) {
      error.value = err.data?.message || err.message || 'Failed to add feed'
      throw err
    } finally {
      loading.value = false
    }
  }

  // Best-effort add: accepts a bare site URL ("vg.no"), discovers its feeds,
  // subscribes directly when the answer is unambiguous, and returns the
  // options list when the site exposes several feeds.
  const smartAddFeed = async (url: string): Promise<SmartAddResult> => {
    loading.value = true
    error.value = null

    try {
      const response = await $fetch<SmartAddResult>('/api/feeds/add-smart', {
        method: 'POST',
        body: { url }
      })

      if (response.type === 'feed_added') {
        // Refresh feeds to get updated unread counts
        await fetchFeeds()
      }

      return response
    } catch (err: any) {
      error.value = err.data?.message || err.message || 'Failed to add feed'
      throw err
    } finally {
      loading.value = false
    }
  }

  const deleteFeed = async (id: number) => {
    loading.value = true
    error.value = null

    try {
      const response = await $fetch<{ success: boolean; deletedArticles: number }>(
        `/api/feeds/${id}`,
        { method: 'DELETE' }
      )

      // Remove from local state
      feeds.value = feeds.value.filter(f => f.id !== id)

      // Clear selection if deleted feed was selected
      if (selectedFeedId.value === id) {
        selectedFeedId.value = null
        selectedTag.value = null
      }

      return response
    } catch (err: any) {
      error.value = err.message || 'Failed to delete feed'
      throw err
    } finally {
      loading.value = false
    }
  }

  const refreshFeed = async (id: number) => {
    refreshing.value = true
    error.value = null

    try {
      const response = await $fetch<{ success: boolean; newArticles: number }>(
        `/api/feeds/${id}/refresh`,
        { method: 'POST' }
      )

      // Refresh feeds to get updated unread counts
      await fetchFeeds()

      return response
    } catch (err: any) {
      error.value = err.data?.message || err.message || 'Failed to refresh feed'
      throw err
    } finally {
      refreshing.value = false
    }
  }

  const syncAll = async () => {
    loading.value = true
    error.value = null

    try {
      let offset = 0
      let hasMore = true
      let lastResponse: any = null
      // Page <=15 RSS feeds per Worker invocation so sync stays under Workers' subrequest cap.
      while (hasMore) {
        lastResponse = await $fetch<any>('/api/sync', {
          method: 'POST',
          body: { offset }
        })
        hasMore = Boolean(lastResponse?.hasMore)
        offset = Number(lastResponse?.nextOffset ?? offset + 15)
        if (!hasMore || offset > 500) break
      }

      await fetchFeeds()

      return lastResponse
    } catch (err: any) {
      error.value = err.message || 'Failed to sync feeds'
      throw err
    } finally {
      loading.value = false
    }
  }

  const updateFeedTags = async (id: number, tags: string[]) => {
    try {
      const response = await $fetch<{ success: boolean; tags: string[] }>(
        `/api/feeds/${id}/tags`,
        {
          method: 'PATCH',
          body: { tags }
        }
      )

      // Update local state
      const feedIndex = feeds.value.findIndex(f => f.id === id)
      if (feedIndex !== -1) {
        feeds.value[feedIndex].tags = response.tags
      }
      if (typeof useTopics === 'function') {
        useTopics().fetchTopics().catch(() => {})
      }

      return response
    } catch (err: any) {
      error.value = err.data?.message || err.message || 'Failed to update feed tags'
      throw err
    }
  }

  // The Sources pace control: persist a feed's deck half-life (hours).
  const updateFeedHalfLife = async (id: number, halfLifeHours: number | null) => {
    try {
      const response = await $fetch<{ success: boolean; halfLifeHours: number | null }>(
        `/api/feeds/${id}`,
        {
          method: 'PATCH',
          body: { halfLifeHours }
        }
      )

      const feedIndex = feeds.value.findIndex(f => f.id === id)
      if (feedIndex !== -1) {
        feeds.value[feedIndex].halfLifeHours = response.halfLifeHours
      }

      return response
    } catch (err: any) {
      error.value = err.data?.message || err.message || 'Failed to update feed'
      throw err
    }
  }

  return {
    feeds: readonly(feeds),
    selectedFeedId,
    selectedTag,
    selectedFeed,
    selectedTagFeeds,
    selectedTagFeedIds,
    allTags,
    feedsByTag,
    totalUnreadCount,
    loading: readonly(loading),
    refreshing: readonly(refreshing),
    error: readonly(error),
    fetchFeeds,
    ensureFeeds,
    adjustUnreadCount,
    resetFeeds,
    addFeed,
    smartAddFeed,
    deleteFeed,
    refreshFeed,
    syncAll,
    updateFeedTags,
    updateFeedHalfLife
  }
}
