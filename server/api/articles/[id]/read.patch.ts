import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { rowsChanged } from '~/server/utils/d1Result'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const id = parseInt(getRouterParam(event, 'id') || '', 10)
  const body = await readBody(event)
  const { isRead, skipped } = body ?? {}

  if (!Number.isSafeInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid article ID' })
  }
  if (typeof isRead !== 'boolean') {
    throw createError({ statusCode: 400, statusMessage: 'isRead must be a boolean' })
  }

  const db = getD1(event)
  const nowIso = new Date().toISOString()
  // When swiped away in Deck/Grid without reading (`skipped: true`), record
  // `skipped_at` ONLY if read_progress < 0.15 so finishing an article in the
  // reader never counts as a negative skip. Undo (`isRead: false`) clears it.
  const result = isRead && skipped === true
    ? await db.prepare(
        `
        UPDATE "Article"
        SET is_read = 1,
            read_at = ?,
            skipped_at = CASE WHEN COALESCE(read_progress, 0) < 0.15 THEN ? ELSE skipped_at END
        WHERE id = ?
          AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)
        `
      ).bind(nowIso, nowIso, id, user.id).run()
    : await db.prepare(
        `
        UPDATE "Article"
        SET is_read = ?,
            read_at = ?,
            skipped_at = CASE WHEN ? = 0 THEN NULL ELSE skipped_at END
        WHERE id = ?
          AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)
        `
      ).bind(isRead ? 1 : 0, isRead ? nowIso : null, isRead ? 1 : 0, id, user.id).run()

  if (!rowsChanged(result)) {
    throw createError({ statusCode: 404, statusMessage: 'Article not found' })
  }

  return { success: true }
})
