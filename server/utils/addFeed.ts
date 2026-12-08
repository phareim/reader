import type { H3Event } from 'h3'
import { getD1 } from '~/server/utils/cloudflare'
import { parseFeed } from '~/server/utils/feedParser'
import { insertArticleWithContent } from '~/server/utils/article-store'
import { lastRowId } from '~/server/utils/d1Result'
import { runPool } from '~/server/utils/pool'
import { normalizeUrl } from '~/server/utils/urlNormalize'
import { findUserCrossFeedMatchesBatch, recordAlsoInOnCanonical } from '~/server/utils/dedupe'
import { loadTasteProfile, scoreOneArticleSync } from '~/server/utils/tasteProfile'

export interface AddedFeed {
  id: number
  title: string
  url: string
  siteUrl?: string | null
  faviconUrl?: string | null
}

export interface AddFeedResult {
  existing: boolean
  feed: AddedFeed
  articlesAdded: number
}

/**
 * Subscribe a user to a feed URL: parse it, insert the Feed row, and store
 * its initial articles. Returns `existing: true` (and adds nothing) when the
 * user already has the URL. Throws if the URL does not parse as a feed.
 * Shared by POST /api/feeds and POST /api/feeds/add-smart.
 */
export async function addFeedForUser(event: H3Event, userId: string, url: string): Promise<AddFeedResult> {
  const db = getD1(event)

  const existingFeed = await db.prepare(
    'SELECT id, title, url FROM "Feed" WHERE user_id = ? AND url = ?'
  ).bind(userId, url).first<{ id: number; title: string; url: string }>()

  if (existingFeed) {
    return {
      existing: true,
      feed: { id: existingFeed.id, title: existingFeed.title, url: existingFeed.url },
      articlesAdded: 0
    }
  }

  const parsedFeed = await parseFeed(url)

  const insertFeed = await db.prepare(
    `
    INSERT INTO "Feed" (
      user_id,
      url,
      title,
      description,
      site_url,
      favicon_url,
      last_fetched_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `
  ).bind(
    userId,
    url,
    parsedFeed.title,
    parsedFeed.description || null,
    parsedFeed.siteUrl || null,
    parsedFeed.faviconUrl || null,
    new Date().toISOString()
  ).run()

  const feedId = lastRowId(insertFeed)
  if (!feedId) {
    throw new Error('Failed to create feed')
  }

  const maxArticles = Number(process.env.MAX_ARTICLES_PER_FEED) || 100
  const articlesToAdd = parsedFeed.items.slice(0, maxArticles)
  const [profile, crossMatches] = await Promise.all([
    loadTasteProfile(event, userId),
    findUserCrossFeedMatchesBatch(
      event,
      userId,
      Number(feedId),
      articlesToAdd.map((item) => normalizeUrl(item.url)),
    ).catch(() => new Map()),
  ])

  // Items are independent (distinct guids under INSERT OR IGNORE), so insert
  // through a small pool — Workers allow ~6 simultaneous connections, and a
  // serial loop over 100 articles × 4 round trips each kept the caller
  // waiting tens of seconds.
  const CONCURRENCY = 5
  const results = await runPool(articlesToAdd, CONCURRENCY, async (item) => {
    const urlNorm = normalizeUrl(item.url)
    const cross = urlNorm ? crossMatches.get(urlNorm) : undefined
    const scored = cross
      ? null
      : scoreOneArticleSync(profile, {
          feedId: Number(feedId),
          feedTitle: parsedFeed.title,
          feedKind: 'rss',
          title: item.title,
          summary: item.summary,
          author: item.author,
          url: item.url,
        })
    const res = await insertArticleWithContent(event, Number(feedId), {
      guid: item.guid,
      title: item.title,
      url: item.url,
      author: item.author,
      content: cross ? undefined : item.content,
      summary: item.summary,
      imageUrl: item.imageUrl,
      publishedAt: item.publishedAt,
      fullTextComplete: item.fullTextComplete,
      markRead: Boolean(cross),
      preserveReadAtNull: Boolean(cross),
      canonicalArticleId: cross?.id,
      tasteScore: scored?.score,
      tasteReasons: scored?.reasons,
    })
    if (res.inserted && cross && res.id) {
      await recordAlsoInOnCanonical(event, cross.id, cross.alsoIn, {
        articleId: res.id,
        feedId: Number(feedId),
        feedTitle: parsedFeed.title,
        source: null,
        url: item.url,
      }).catch(() => {})
      return { inserted: false, id: res.id }
    }
    return res
  })
  const articlesAdded = results.filter((r) => r.inserted).length

  return {
    existing: false,
    feed: {
      id: Number(feedId),
      title: parsedFeed.title,
      url,
      siteUrl: parsedFeed.siteUrl,
      faviconUrl: parsedFeed.faviconUrl
    },
    articlesAdded
  }
}
