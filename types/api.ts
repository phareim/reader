/**
 * Shared TypeScript types for Reader API responses
 * Used by both the Nuxt server and MCP server
 */

import type { Feed, Article, ArticlesResponse } from './index'
export type { Feed, Article, ArticlesResponse }

export interface FeedsResponse {
  feeds: Feed[]
}

export interface SavedArticle {
  id: number
  feedId: number
  feedTitle: string
  title: string
  url: string
  author: string | null
  content: string | null
  summary: string | null
  publishedAt: string | null
  isRead: boolean
  savedAt: string
  savedId: number
  tags: string[]
}

export interface SavedArticlesResponse {
  articles: SavedArticle[]
}

export interface SaveArticleResponse {
  success: boolean
  savedArticle: {
    id: number
    articleId: number
    savedAt: string
  }
}

export interface UnsaveArticleResponse {
  success: boolean
}

export interface TagArticleResponse {
  success: boolean
  tags: string[]
}

export interface Tag {
  id: number
  name: string
  color: string | null
  createdAt: string
  feedCount: number
  savedArticleCount: number
}

export interface TagsResponse {
  tags: Tag[]
}

export interface AddManualArticleResponse {
  success: boolean
  article: {
    id: number
    title: string
    url: string
    savedAt: string
  }
  tags: string[]
}
