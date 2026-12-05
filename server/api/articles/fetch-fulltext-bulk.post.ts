import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { fetchFullText, updateFullTextStatus } from '~/server/utils/fulltext'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const body = await readBody(event)
  const { tag, limit = 20 } = body ?? {}

  if (!tag || typeof tag !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'tag is required' })
  }

  const articleLimit = Math.min(Math.max(1, Number(limit) || 15), 15)
  const db = getD1(event)

  // Get feed IDs for this tag
  const tagFeeds = await db.prepare(
    `SELECT ft.feed_id
     FROM "FeedTag" ft
     JOIN "Tag" t ON t.id = ft.tag_id
     WHERE t.user_id = ? AND t.name = ?`
  ).bind(user.id, tag).all()

  const feedIds = (tagFeeds.results || []).map((row: any) => Number(row.feed_id)).filter(Number.isSafeInteger)
  if (feedIds.length === 0) {
    return { results: [] }
  }

  // Get pending articles under this tag (stay under D1's 100-bound-param cap)
  const inClause = feedIds.length > 90 ? feedIds.join(',') : feedIds.map(() => '?').join(',')
  const bindParams = feedIds.length > 90 ? [articleLimit] : [...feedIds, articleLimit]
  const articles = await db.prepare(
    `SELECT a.id, a.url, a.content_key
     FROM "Article" a
     JOIN "Feed" f ON f.id = a.feed_id
     WHERE a.feed_id IN (${inClause})
       AND f.kind != 'found'
       AND a.full_text_status = 'pending'
     ORDER BY a.published_at DESC
     LIMIT ?`
  ).bind(...bindParams).all()

  const rows = articles.results || []
  const results: { articleId: number; status: string; error?: string }[] = []

  // Sequential fetching to be polite to source servers
  for (const row of rows) {
    const result = await fetchFullText(event, {
      id: row.id as number,
      url: row.url as string,
      contentKey: row.content_key as string | null
    })
    if (result.status !== 'fetched') {
      await updateFullTextStatus(event, row.id as number, result.status, result.error)
    }
    results.push({
      articleId: row.id as number,
      status: result.status,
      error: result.error
    })
  }

  return { results }
})
