import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const articleId = parseInt(getRouterParam(event, 'id') || '', 10)
  if (!Number.isSafeInteger(articleId) || articleId <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid article ID' })
  }

  const db = getD1(event)
  const article = await db.prepare(
    `
    SELECT a.id, a.feed_id
    FROM "Article" a
    JOIN "Feed" f ON f.id = a.feed_id
    WHERE a.id = ? AND f.user_id = ?
    `
  ).bind(articleId, user.id).first<{ id: number; feed_id: number }>()

  if (!article) {
    throw createError({ statusCode: 404, statusMessage: 'Article not found' })
  }

  const now = new Date().toISOString()
  await db.prepare(
    `
    INSERT OR IGNORE INTO "SavedArticle" (user_id, article_id, saved_at)
    VALUES (?, ?, ?)
    `
  ).bind(user.id, articleId, now).run()

  const savedArticle = await db.prepare(
    `
    SELECT id, saved_at
    FROM "SavedArticle"
    WHERE user_id = ? AND article_id = ?
    `
  ).bind(user.id, articleId).first<{ id: number; saved_at: string }>()

  if (!savedArticle) {
    throw createError({ statusCode: 500, statusMessage: 'Failed to save article' })
  }

  // Copy the feed's tags onto the saved article in a single SQL statement.
  await db.prepare(
    `
    INSERT OR IGNORE INTO "SavedArticleTag" (saved_article_id, tag_id, tagged_at)
    SELECT ?, ft.tag_id, ?
    FROM "FeedTag" ft
    JOIN "Tag" t ON t.id = ft.tag_id
    WHERE ft.feed_id = ? AND t.user_id = ?
    `
  ).bind(savedArticle.id, now, article.feed_id, user.id).run()

  return {
    success: true,
    savedArticle: {
      id: savedArticle.id,
      articleId,
      savedAt: savedArticle.saved_at
    }
  }
})
