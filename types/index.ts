export interface Feed {
  id: number
  title: string
  url: string
  description?: string | null
  siteUrl?: string | null
  faviconUrl?: string | null
  tags: string[]
  unreadCount: number
  lastFetchedAt?: string | null
  lastError?: string | null
  errorCount: number
  newestArticleAt?: string | null
  isActive: boolean
  kind?: 'rss' | 'found' | 'manual'
  /** Deck half-life in hours; null = default pace (utils/decay.ts DECAY). */
  halfLifeHours?: number | null
}

export type TasteReasonCode =
  | 'cross_source'
  | 'sfl_domain'
  | 'sfl_topic'
  | 'feed_favorite'
  | 'feed_low'
  | 'author_match'
  | 'topic_match'
  | 'direct_capture'
  | 'video'
  | 'newsletter'
  | 'jev_high'
  | 'user_boost'
  | 'user_mute'
  | 'slow_gem'

export interface TasteReason {
  code: TasteReasonCode
  label: string
  detail?: string
  impact: number
}

export interface AlsoInSource {
  articleId: number
  feedId: number
  feedTitle: string
  source?: string | null
  url?: string | null
}

export interface Article {
  id: number
  feedId: number
  feedTitle: string
  feedFavicon?: string | null
  feedKind?: 'rss' | 'found' | 'manual'
  guid: string
  title: string
  url: string
  author?: string | null
  content?: string | null
  summary?: string | null
  imageUrl?: string | null
  fullTextStatus?: string | null
  publishedAt?: string | null
  source?: string | null
  isRead: boolean
  isStarred: boolean
  readAt?: string | null
  readProgress?: number
  tasteScore?: number | null
  tasteReasons?: TasteReason[]
  alsoIn?: AlsoInSource[]
  savedId?: number  // Present when article is saved (for tag management)
  tags?: string[]   // Tags for saved articles
}

export interface ArticlesResponse {
  articles: Article[]
  hasMore: boolean
  filteredOutCount?: number
  surfaceMode?: 'morning' | 'all'
  hasTasteProfile?: boolean
  morningThreshold?: number
}

export interface SyncResult {
  feedId: number
  feedTitle: string
  success: boolean
  newArticles?: number
  error?: string
}

export interface SyncResponse {
  results: SyncResult[]
  summary: {
    total: number
    succeeded: number
    failed: number
    newArticles: number
  }
}

