import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { rowsChanged } from '~/server/utils/d1Result'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const id = parseInt(getRouterParam(event, 'id') || '', 10)
  const body = await readBody(event)
  const { isRead } = body ?? {}

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid article ID' })
  }
  if (typeof isRead !== 'boolean') {
    throw createError({ statusCode: 400, statusMessage: 'isRead must be a boolean' })
  }

  const db = getD1(event)
  const result = await db.prepare(
    `
    UPDATE "Article"
    SET is_read = ?, read_at = ?
    WHERE id = ?
      AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)
    `
  ).bind(isRead ? 1 : 0, isRead ? new Date().toISOString() : null, id, user.id).run()

  if (!rowsChanged(result)) {
    throw createError({ statusCode: 404, statusMessage: 'Article not found' })
  }

  return { success: true }
})
