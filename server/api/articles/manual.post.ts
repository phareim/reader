/**
 * POST /api/articles/manual
 * Add a manual article (not from RSS feed) and save it
 * This allows Claude to add articles it finds interesting
 */

import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { z } from 'zod'
import { insertArticleWithContent } from '~/server/utils/article-store'
import { getOrCreateTag } from '~/server/utils/tags'
import { lastRowId } from '~/server/utils/d1Result'
import { isHttpUrl } from '~/server/utils/safeUrl'

const httpUrlSchema = z.string().url().refine(isHttpUrl, 'URL must use http:// or https://')

const manualArticleSchema = z.object({
  title: z.string().min(1).max(500),
  url: httpUrlSchema,
  content: z.string().optional(),
  summary: z.string().optional(),
  author: z.string().optional(),
  imageUrl: httpUrlSchema.optional(),
  tags: z.array(z.string().min(1).max(50)).optional()
})

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const body = await readBody(event)
  const validation = manualArticleSchema.safeParse(body)

  if (!validation.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request body',
      data: validation.error.issues
    })
  }

  const { title, url, content, summary, author, imageUrl, tags } = validation.data

  try {
    const db = getD1(event)
    const manualFeedUrl = `manual://${user.id}`

    let feed = await db.prepare(
      'SELECT id FROM "Feed" WHERE user_id = ? AND url = ?'
    ).bind(user.id, manualFeedUrl).first()

    if (!feed) {
      const insertFeed = await db.prepare(
        `
        INSERT INTO "Feed" (
          user_id,
          url,
          title,
          description,
          site_url,
          favicon_url,
          last_fetched_at,
          is_active,
          kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual')
        `
      ).bind(
        user.id,
        manualFeedUrl,
        'Manual Additions',
        'Manually added articles',
        null,
        null,
        new Date().toISOString(),
        0
      ).run()

      feed = { id: lastRowId(insertFeed) }
    }

    if (!feed?.id) {
      throw new Error('Failed to create manual feed')
    }

    const articleInsert = await insertArticleWithContent(event, Number(feed.id), {
      guid: url,
      title,
      url,
      author,
      content,
      summary,
      imageUrl
    })

    let articleId = articleInsert.id
    if (!articleId) {
      const existing = await db.prepare(
        'SELECT id FROM "Article" WHERE feed_id = ? AND guid = ?'
      ).bind(feed.id, url).first()
      articleId = existing?.id || null
    }

    if (!articleId) {
      throw new Error('Failed to create article')
    }

    await db.prepare(
      `
      INSERT OR IGNORE INTO "SavedArticle" (user_id, article_id, saved_at)
      VALUES (?, ?, ?)
      `
    ).bind(user.id, articleId, new Date().toISOString()).run()

    const savedArticle = await db.prepare(
      `
      SELECT id, saved_at
      FROM "SavedArticle"
      WHERE user_id = ? AND article_id = ?
      `
    ).bind(user.id, articleId).first()

    if (!savedArticle) {
      throw new Error('Failed to save article')
    }

    const now = new Date().toISOString()
    for (const tagName of tags || []) {
      const tagId = await getOrCreateTag(db, user.id, tagName)
      await db.prepare(
        'INSERT OR IGNORE INTO "SavedArticleTag" (saved_article_id, tag_id, tagged_at) VALUES (?, ?, ?)'
      ).bind(savedArticle.id, tagId, now).run()
    }

    return {
      success: true,
      article: {
        id: articleId,
        title,
        url,
        savedAt: savedArticle.saved_at
      },
      tags: tags || []
    }
  } catch (error: any) {
    console.error('Error adding manual article:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to add manual article',
      message: error.message
    })
  }
})
