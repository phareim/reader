import type { Article, ArticlesResponse } from '~/types'
import { cardImageUrl } from '~/utils/cardData'
import { GRID, nextPageOffset, dedupeAppend } from '~/utils/grid'

// Client-only, per-tab caches for the deck → reader hand-off (module scope,
// never useState: they hold promises and must not reach the SSR payload).
// fullTextInflight: running prefetchArticle full-text fetches, so a warm-up
// of the same article waits for the richer body instead of racing it.
// warmArticles: GET /api/articles/:id responses fetched while the card sat
// on top of the deck — opening it then renders without a network wait.
const fullTextInflight = new Map<number, Promise<unknown>>()
const warmArticles = new Map<number, { at: number; promise: Promise<any> }>()
const WARM_TTL_MS = 5 * 60 * 1000
const WARM_MAX_ENTRIES = 5

interface ListQuery {
  feedId?: number
  feedIds?: number[]
  tag?: string
}

export const useArticles = () => {
  const articles = useState<Article[]>('articles', () => [])
  // Ids we've already fired a background prefetch for this session — a full-text
  // fetch is one external round-trip + R2 write, so never repeat one.
  const prefetched = useState<Set<number>>('articlesPrefetched', () => new Set())
  const selectedArticleId = useState<number | null>('selectedArticleId', () => null)
  const showUnreadOnly = useState<boolean>('showUnreadOnly', () => true)
  const loading = useState<boolean>('articlesLoading', () => false)
  const error = useState<string | null>('articlesError', () => null)
  // Pagination state for the grid's infinite scroll. `lastQuery` remembers the
  // filter of the last full fetch so loadMoreArticles re-issues the same query;
  // null means the current list is not pageable (saved-articles mode).
  const total = useState<number>('articlesTotal', () => 0)
  const hasMore = useState<boolean>('articlesHasMore', () => false)
  const loadingMore = useState<boolean>('articlesLoadingMore', () => false)
  const lastQuery = useState<ListQuery | null>('articlesLastQuery', () => null)
  // Skips past a stale window stretch after an all-duplicate page (new
  // arrivals shifted the unread window right under us) — see utils/grid.ts.
  const extraOffset = useState<number>('articlesExtraOffset', () => 0)
  // Personal taste surfacing metadata returned by GET /api/articles?surface=...
  const filteredOutCount = useState<number>('articlesFilteredOutCount', () => 0)
  const hasTasteProfile = useState<boolean>('articlesHasTasteProfile', () => false)
  const morningThreshold = useState<number>('articlesMorningThreshold', () => 52)
  const effectiveSurfaceMode = useState<'morning' | 'all'>('articlesEffectiveSurface', () => 'all')

  const selectedArticle = computed(() =>
    articles.value.find(a => a.id === selectedArticleId.value)
  )

  const displayedArticles = computed(() => {
    if (showUnreadOnly.value) {
      // Show unread articles + currently selected article (even if read)
      return articles.value.filter(a => !a.isRead || a.id === selectedArticleId.value)
    }
    return articles.value
  })

  const unreadArticles = computed(() =>
    articles.value.filter(a => !a.isRead)
  )

  // One param builder shared by the first page and load-more so the two
  // requests can never drift onto different filters.
  const buildListParams = (q: ListQuery) => {
    const params: any = {}

    // If feedIds array is provided (for tag-based fetching), use it
    if (q.feedIds && q.feedIds.length > 0) {
      params.feedIds = q.feedIds.join(',')
    } else if (q.feedId !== undefined) {
      params.feedId = q.feedId
    }

    if (q.tag) params.tag = q.tag

    if (showUnreadOnly.value) {
      params.isRead = 'false'
      // Half-life mode: the unread entrance orders by age-in-half-lives and
      // lets articles past the fade horizon rest (see utils/decay.ts).
      params.decay = 'true'
      if (q.feedId === undefined) {
        const surfaceApi = typeof useSurfaceMode === 'function' ? useSurfaceMode() : null
        params.surface = surfaceApi?.surfaceMode.value ?? 'morning'
      }
    }

    // Exclude saved articles from feed views
    params.excludeSaved = 'true'

    return params
  }

  const fetchArticles = async (feedId?: number, feedIds?: number[], tag?: string) => {
    // Special case: feedId = -1 means fetch saved articles
    if (feedId === -1) {
      return fetchSavedArticles(tag)
    }

    loading.value = true
    error.value = null

    try {
      const query: ListQuery = { feedId, feedIds, tag }
      const response = await $fetch<ArticlesResponse>('/api/articles', {
        params: { ...buildListParams(query), limit: 100 }
      })

      articles.value = response.articles
      total.value = response.articles.length
      hasMore.value = response.hasMore
      lastQuery.value = query
      extraOffset.value = 0
      filteredOutCount.value = response.filteredOutCount ?? 0
      if (typeof response.hasTasteProfile === 'boolean') {
        hasTasteProfile.value = response.hasTasteProfile
      }
      if (typeof response.morningThreshold === 'number') {
        morningThreshold.value = response.morningThreshold
      }
      if (response.surfaceMode) {
        effectiveSurfaceMode.value = response.surfaceMode
      }
    } catch (err: any) {
      if (err?.statusCode === 404 && (tag || feedId !== undefined)) throw err
      error.value = err.message || 'Failed to fetch articles'
      console.error('Error fetching articles:', err)
    } finally {
      loading.value = false
    }
  }

  const fetchSavedArticles = async (tag?: string) => {
    loading.value = true
    error.value = null

    try {
      const params: any = {}
      if (tag) {
        params.tag = tag
      }

      const response = await $fetch<{ articles: Article[] }>('/api/saved-articles', {
        params
      })
      articles.value = response.articles
      // Saved-articles mode is never paginated — keep the grid machinery out.
      total.value = response.articles.length
      hasMore.value = false
      lastQuery.value = null
      extraOffset.value = 0
    } catch (err: any) {
      error.value = err.message || 'Failed to fetch saved articles'
      console.error('Error fetching saved articles:', err)
    } finally {
      loading.value = false
    }
  }

  const markReadLocally = (id: number, isRead = true) => {
    const article = articles.value.find(a => a.id === id)
    if (!article || article.isRead === isRead) return
    article.isRead = isRead
    article.readAt = isRead ? new Date().toISOString() : null
    const { adjustUnreadCount } = useFeeds()
    adjustUnreadCount(article.feedId, isRead ? -1 : 1)
  }

  const markAsRead = async (id: number, isRead: boolean) => {
    // Optimistic update + local unread badge adjustment (avoids firing a full
    // GET /api/feeds D1 query on every single swipe).
    const article = articles.value.find(a => a.id === id)
    const prevRead = article?.isRead
    if (article) {
      article.isRead = isRead
      article.readAt = isRead ? new Date().toISOString() : null
    }
    const { adjustUnreadCount } = useFeeds()
    if (article && prevRead !== isRead) {
      adjustUnreadCount(article.feedId, isRead ? -1 : 1)
    }

    try {
      await $fetch(`/api/articles/${id}/read`, {
        method: 'PATCH',
        body: { isRead }
      })
    } catch (err: any) {
      // Revert optimistic update on error
      if (article) {
        article.isRead = !isRead
        article.readAt = null
        if (prevRead !== isRead) {
          adjustUnreadCount(article.feedId, isRead ? 1 : -1)
        }
      }
      error.value = err.message || 'Failed to update article'
      throw err
    }
  }

  const recordSkip = (id: number) => {
    if (!import.meta.client) return
    $fetch(`/api/articles/${id}/skip`, { method: 'POST' }).catch(() => {
      // Best-effort negative taste feedback — never interrupt reading or swiping.
    })
  }

  const markAllAsRead = async (feedId?: number, tag?: string) => {
    loading.value = true
    error.value = null

    try {
      const body: any = {}
      if (feedId !== undefined) {
        body.feedId = feedId
      } else if (tag) {
        body.tag = tag
      }

      const response = await $fetch<{ markedCount: number }>('/api/articles/mark-all-read', {
        method: 'POST',
        body
      })

      // Update local state
      articles.value.forEach(article => {
        if (feedId === undefined || article.feedId === feedId) {
          article.isRead = true
          article.readAt = new Date().toISOString()
        }
      })

      // Trigger feeds refresh in background (non-blocking)
      const { fetchFeeds } = useFeeds()
      fetchFeeds().catch(err => console.error('Background feed refresh failed:', err))

      return response
    } catch (err: any) {
      error.value = err.message || 'Failed to mark all as read'
      throw err
    } finally {
      loading.value = false
    }
  }

  /**
   * Load the next page of the current list query (the grid's infinite
   * scroll). The offset is the count of already-fetched rows that still match
   * the unread+unsaved filter — marking read/saving shrinks the server's
   * window, so that count IS the position of the first unfetched row (see
   * utils/grid.ts nextPageOffset). Appends with id-dedupe; a page that comes
   * back all-duplicates bumps extraOffset so the sentinel loop terminates.
   */
  const loadMoreArticles = async () => {
    if (loading.value || loadingMore.value || !hasMore.value || !lastQuery.value) return
    loadingMore.value = true

    try {
      const { savedArticleIds } = useSavedArticles()
      const offset = nextPageOffset(articles.value, savedArticleIds.value, extraOffset.value)
      const response = await $fetch<ArticlesResponse>('/api/articles', {
        params: { ...buildListParams(lastQuery.value), limit: GRID.PAGE_SIZE, offset }
      })

      const { merged, added } = dedupeAppend(articles.value, response.articles)
      articles.value = merged
      total.value = merged.length
      hasMore.value = response.hasMore
      if (added === 0 && response.hasMore && response.articles.length > 0) {
        extraOffset.value += response.articles.length
      }
    } catch (err: any) {
      error.value = err.message || 'Failed to load more articles'
    } finally {
      loadingMore.value = false
    }
  }

  /**
   * Warm the card *behind* the top of the deck: run its full-text fetch so the
   * source page's og:image backfills `imageUrl` (an imageless card gains a
   * picture in the peek) and its body lands in R2 (opening it is then instant).
   * Fire-and-forget, deduped, and only for cards that would actually gain from
   * it — a card that already has a usable image, or was already fetched/failed,
   * is left alone so we never spend a round-trip for nothing.
   */
  const prefetchArticle = async (id: number) => {
    if (prefetched.value.has(id)) return
    const article = articles.value.find(a => a.id === id)
    if (!article) return
    const status = article.fullTextStatus
    if (status === 'fetched' || status === 'failed' || status === 'skipped') return
    if (cardImageUrl(article.imageUrl)) return // already shows a picture
    prefetched.value = new Set(prefetched.value).add(id)

    try {
      const request = $fetch<{ status: string; imageUrl: string | null }>(
        `/api/articles/${id}/fetch-fulltext`,
        { method: 'POST' }
      )
      fullTextInflight.set(id, request.catch(() => {}))
      const res = await request.finally(() => fullTextInflight.delete(id))
      // Mutating the object in place is reactive (Vue tracks the array element),
      // and the deck's card snapshot shares these same object references.
      const target = articles.value.find(a => a.id === id)
      if (target) {
        if (res.imageUrl) target.imageUrl = res.imageUrl
        target.fullTextStatus = res.status
      }
    } catch {
      // Best-effort — the reader still fetches on open. Leave it in the deduped
      // set so a flaky page isn't hammered on every deck shuffle.
    }
  }

  /**
   * Fetch an article's reader payload ahead of the tap that opens it. The
   * reader takes it with loadArticle(); one use per warm-up, and entries
   * expire so a long-open deck never hands the reader a stale body.
   */
  const warmArticle = (id: number) => {
    if (!import.meta.client) return
    const existing = warmArticles.get(id)
    if (existing && Date.now() - existing.at < WARM_TTL_MS) return
    const promise = Promise.resolve(fullTextInflight.get(id))
      .then(() => $fetch(`/api/articles/${id}`))
    promise.catch(() => warmArticles.delete(id))
    warmArticles.set(id, { at: Date.now(), promise })
    while (warmArticles.size > WARM_MAX_ENTRIES) {
      const oldestKey = warmArticles.keys().next().value
      if (oldestKey === undefined) break
      warmArticles.delete(oldestKey)
    }
  }

  /** The reader's article load: a warm copy when there is one, else the network. */
  const loadArticle = async (id: number): Promise<any> => {
    const warm = warmArticles.get(id)
    warmArticles.delete(id)
    if (warm && Date.now() - warm.at < WARM_TTL_MS) {
      try {
        return await warm.promise
      } catch {
        // fall through to a fresh fetch
      }
    }
    return $fetch(`/api/articles/${id}`)
  }

  // Clear articles immediately (for navigation transitions)
  const clearArticles = () => {
    articles.value = []
    selectedArticleId.value = null
    total.value = 0
    hasMore.value = false
    lastQuery.value = null
    extraOffset.value = 0
  }

  return {
    articles: readonly(articles),
    selectedArticleId,
    selectedArticle,
    showUnreadOnly,
    displayedArticles,
    unreadArticles,
    loading: readonly(loading),
    error: readonly(error),
    total: readonly(total),
    hasMore: readonly(hasMore),
    loadingMore: readonly(loadingMore),
    filteredOutCount: readonly(filteredOutCount),
    hasTasteProfile: readonly(hasTasteProfile),
    morningThreshold: readonly(morningThreshold),
    effectiveSurfaceMode: readonly(effectiveSurfaceMode),
    fetchArticles,
    loadMoreArticles,
    markAsRead,
    markReadLocally,
    recordSkip,
    markAllAsRead,
    prefetchArticle,
    warmArticle,
    loadArticle,
    clearArticles
  }
}
