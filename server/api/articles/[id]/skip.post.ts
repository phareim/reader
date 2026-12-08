import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { rowsChanged } from '~/server/utils/d1Result'

/**
 * POST /api/articles/:id/skip — records an explicit deck skip (swipe down)
 * without marking the article read, feeding negative taste feedback to the
 * personal ranking engine.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const id = parseInt(getRouterParam(event, 'id') || '', 10)

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid article ID' })
  }

  const db = getD1(event)
  const result = await db.prepare(
    `
    UPDATE "Article"
    SET skipped_at = CASE WHEN COALESCE(read_progress, 0) < 0.15 THEN ? ELSE skipped_at END
    WHERE id = ?
      AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)
    `,
  ).bind(new Date().toISOString(), id, user.id).run()

  if (!rowsChanged(result)) {
    throw createError({ statusCode: 404, statusMessage: 'Article not found' })
  }

  return { success: true }
})
