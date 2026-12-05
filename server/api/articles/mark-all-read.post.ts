import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { rowsChanged } from '~/server/utils/d1Result'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const body = await readBody(event)
  const { feedId, tag, articleIds } = body ?? {}

  const db = getD1(event)

  // A present articleIds array is the scope: an empty one marks nothing.
  if (Array.isArray(articleIds) && articleIds.length === 0) {
    return { markedCount: 0 }
  }

  // Specific article IDs: chunk at 90 to stay under D1's 100-bound-parameter cap.
  if (articleIds && Array.isArray(articleIds) && articleIds.length > 0) {
    const ids = articleIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
    if (ids.length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid article IDs' })
    }

    const now = new Date().toISOString()
    let markedCount = 0
    const CHUNK = 90
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK)
      const placeholders = slice.map(() => '?').join(',')
      const result = await db.prepare(
        `UPDATE "Article" SET is_read = 1, read_at = ?
         WHERE id IN (${placeholders})
           AND is_read = 0
           AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)`
      ).bind(now, ...slice, user.id).run()
      markedCount += rowsChanged(result)
    }

    return { markedCount }
  }

  let targetFeedId: number | undefined
  let tagFeedIds: number[] | undefined

  if (feedId === undefined && typeof tag === 'string' && tag.trim()) {
    const tagRow = await db.prepare(
      'SELECT id FROM "Tag" WHERE user_id = ? AND name = ? COLLATE NOCASE'
    ).bind(user.id, tag.trim()).first<{ id: number }>()

    if (!tagRow) {
      throw createError({ statusCode: 404, statusMessage: 'Tag not found' })
    }

    const feedsResult = await db.prepare(
      'SELECT ft.feed_id AS id FROM "FeedTag" ft JOIN "Feed" f ON f.id = ft.feed_id WHERE ft.tag_id = ? AND f.user_id = ?'
    ).bind(tagRow.id, user.id).all()

    tagFeedIds = (feedsResult.results || []).map((row: any) => Number(row.id))
    if (tagFeedIds.length === 0) {
      return { markedCount: 0 }
    }
  }

  if (feedId !== undefined) {
    targetFeedId = Number(feedId)
    if (!Number.isSafeInteger(targetFeedId) || targetFeedId <= 0) {
      throw createError({ statusCode: 400, statusMessage: 'feedId must be a number' })
    }

    const feed = await db.prepare('SELECT id FROM "Feed" WHERE id = ? AND user_id = ?')
      .bind(targetFeedId, user.id)
      .first()

    if (!feed) {
      throw createError({ statusCode: 404, statusMessage: 'Feed not found' })
    }
  }

  const params: any[] = [user.id]
  let where = 'is_read = 0 AND feed_id IN (SELECT id FROM "Feed" WHERE user_id = ?)'

  if (targetFeedId !== undefined) {
    where += ' AND feed_id = ?'
    params.push(targetFeedId)
  } else if (tagFeedIds && tagFeedIds.length > 90) {
    where += ` AND feed_id IN (${tagFeedIds.filter(Number.isSafeInteger).join(',')})`
  } else if (tagFeedIds) {
    where += ` AND feed_id IN (${tagFeedIds.map(() => '?').join(',')})`
    params.push(...tagFeedIds)
  }

  const result = await db.prepare(
    `UPDATE "Article" SET is_read = 1, read_at = ? WHERE ${where}`
  ).bind(new Date().toISOString(), ...params).run()

  return { markedCount: rowsChanged(result) }
})
