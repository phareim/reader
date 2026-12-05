import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'

export default defineEventHandler(async (event) => {
  // Get authenticated user (supports both session and MCP token)
  const user = await getAuthenticatedUser(event)

  try {
    const db = getD1(event)

    // Get optional tag filter from query params
    const query = getQuery(event)

    // `?fields=ids`: just the saved article ids — what the deck and the reader
    // need to know "is this saved?", without the full shelf rows (~1 KB
    // instead of ~56 KB).
    if (query.fields === 'ids') {
      const ids = await db.prepare('SELECT article_id FROM "SavedArticle" WHERE user_id = ?')
        .bind(user.id).all()
      return { ids: (ids.results || []).map((row: any) => row.article_id as number) }
    }
    const tagFilter = query.tag as string | undefined

    const params: any[] = [user.id]
    let where = 'sa.user_id = ?'

    if (tagFilter) {
      if (tagFilter === '__inbox__') {
        where += ' AND NOT EXISTS (SELECT 1 FROM "SavedArticleTag" sat2 WHERE sat2.saved_article_id = sa.id)'
      } else {
        where += `
          AND EXISTS (
            SELECT 1
            FROM "SavedArticleTag" sat2
            JOIN "Tag" t2 ON t2.id = sat2.tag_id
            WHERE sat2.saved_article_id = sa.id AND t2.name = ?
          )
        `
        params.push(tagFilter)
      }
    }

    const limitRaw = parseInt(String(query.limit ?? ''), 10)
    const offsetRaw = parseInt(String(query.offset ?? ''), 10)
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 200
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0

    const savedArticlesResult = await db.prepare(
      `
      SELECT
        sa.id AS saved_id,
        sa.saved_at,
        a.id AS article_id,
        a.feed_id,
        a.title,
        a.url,
        a.author,
        a.summary,
        a.image_url,
        a.published_at,
        a.is_read,
        f.title AS feed_title,
        f.favicon_url AS feed_favicon,
        -- json_group_array, not GROUP_CONCAT: a tag name may contain a comma.
        json_group_array(DISTINCT t.name) FILTER (WHERE t.name IS NOT NULL) AS tags
      FROM "SavedArticle" sa
      JOIN "Article" a ON a.id = sa.article_id
      JOIN "Feed" f ON f.id = a.feed_id
      LEFT JOIN "SavedArticleTag" sat ON sat.saved_article_id = sa.id
      LEFT JOIN "Tag" t ON t.id = sat.tag_id
      WHERE ${where}
      GROUP BY sa.id
      ORDER BY sa.saved_at DESC
      LIMIT ? OFFSET ?
      `
    ).bind(...params, limit + 1, offset).all()

    const rows = savedArticlesResult.results || []
    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows

    return {
      articles: pageRows.map((saved: any) => ({
        id: saved.article_id,
        feedId: saved.feed_id,
        feedTitle: saved.feed_title,
        feedFavicon: saved.feed_favicon,
        title: saved.title,
        url: saved.url,
        author: saved.author,
        content: null,
        summary: saved.summary,
        imageUrl: saved.image_url,
        publishedAt: saved.published_at,
        isRead: Boolean(saved.is_read),
        savedAt: saved.saved_at,
        savedId: saved.saved_id,
        tags: (JSON.parse(saved.tags || '[]') as string[]).sort()
      })),
      hasMore,
    }
  } catch (error: any) {
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch saved articles',
      message: error.message
    })
  }
})
