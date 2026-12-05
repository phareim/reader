import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { getSflConfig, createQuoteIdea, findOrCreateTag, tagIdea, deleteIdea } from '~/server/utils/sfl'
import { getTasteConfig, createQuoteItem } from '~/server/utils/taste'
import { lastRowId } from '~/server/utils/d1Result'
import { extractHashtags } from '~/utils/hashtags'
import { isPersonalUser } from '~/server/utils/personal'

/**
 * Create a highlight: push the marked passage to SFL as a self-contained
 * `quote` idea (with any `#hashtags` in the note promoted to real SFL tags),
 * then store the local anchor row. Fails soft if SFL is unconfigured — the
 * mark still persists locally with `sfl_idea_id = NULL`.
 *
 * After the row exists, the passage is also mirrored to taste-maker as a
 * `quote` item (needs the row id for its idempotency key, hence post-insert).
 * That mirror is fully best-effort — `taste_item_id = NULL` marks a miss,
 * repairable via scripts/taste-highlight-backfill.mjs.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const articleId = parseInt(getRouterParam(event, 'id') || '')
  if (isNaN(articleId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid article ID' })
  }

  const body = await readBody(event)
  const quote = typeof body?.quote === 'string' ? body.quote.trim() : ''
  const note = typeof body?.note === 'string' ? body.note.trim() : ''
  const startOffset = Number(body?.startOffset)
  const endOffset = Number(body?.endOffset)
  if (!quote || !Number.isInteger(startOffset) || !Number.isInteger(endOffset) || endOffset <= startOffset) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid highlight' })
  }

  const db = getD1(event)
  const article = await db.prepare(
    `
    SELECT a.id, a.url, a.title
    FROM "Article" a
    JOIN "Feed" f ON f.id = a.feed_id
    WHERE a.id = ? AND f.user_id = ?
    `
  ).bind(articleId, user.id).first<{ id: number; url: string; title: string }>()

  if (!article) {
    throw createError({ statusCode: 404, statusMessage: 'Article not found' })
  }

  // Push to SFL. Fail soft when unconfigured so highlighting works offline.
  // Non-personal accounts skip the mirror entirely — their highlights are
  // local-only (SFL is Petter's personal knowledge pipeline).
  let sflIdeaId: string | null = null
  if (isPersonalUser(event, user)) {
    try {
      const cfg = getSflConfig(event)
      const { ideaId } = await createQuoteIdea(cfg, {
        text: quote,
        note: note || undefined,
        sourceUrl: article.url,
        sourceTitle: article.title,
      })
      sflIdeaId = ideaId

      // Best-effort: promote inline #hashtags to real SFL tags on the quote.
      for (const name of extractHashtags(note)) {
        const tagId = await findOrCreateTag(cfg, name)
        if (tagId) await tagIdea(cfg, ideaId, tagId)
      }
    } catch (err: any) {
      // 503 = SFL not configured: keep the local highlight. Any other SFL error
      // (network/timeout/malformed) is a real failure the user should see.
      if (err?.statusCode !== 503) throw err
    }
  }

  const now = new Date().toISOString()
  let insert
  try {
    insert = await db.prepare(
      `
      INSERT INTO "Highlight"
        (user_id, article_id, sfl_idea_id, quote, note, start_offset, end_offset, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
    ).bind(user.id, articleId, sflIdeaId, quote, note || null, startOffset, endOffset, now).run()
  } catch (err) {
    // Compensate like elevate.post.ts: the quote idea exists in SFL but the
    // local row does not, and quotes carry no url for SFL to dedupe a retry
    // on — so undo it rather than leave an orphan per failed attempt.
    if (sflIdeaId) {
      try {
        await deleteIdea(getSflConfig(event), sflIdeaId)
      } catch {
        // best-effort: the original write error is what the caller must see
      }
    }
    throw err
  }

  const highlightId = lastRowId(insert)

  // Mirror into taste-maker (one-way: encounter here, refine there). Runs
  // in waitUntil on Cloudflare Workers so highlight creation returns immediately.
  let tasteItemId: string | null = null
  if (isPersonalUser(event, user) && highlightId) {
    const tasteCfg = getTasteConfig(event)
    if (tasteCfg) {
      const mirror = async () => {
        const id = await createQuoteItem(tasteCfg, {
          highlightId,
          quote,
          note: note || undefined,
          sourceUrl: article.url,
          sourceTitle: article.title,
        })
        if (id) {
          tasteItemId = id
          await db.prepare(`UPDATE "Highlight" SET taste_item_id = ? WHERE id = ?`)
            .bind(id, highlightId).run()
        }
      }
      const waitUntil = event.context.cloudflare?.context?.waitUntil
      if (waitUntil) waitUntil(mirror().catch(() => {}))
      else await mirror()
    }
  }

  return {
    success: true,
    highlight: {
      id: highlightId,
      articleId,
      sflIdeaId,
      tasteItemId,
      quote,
      note: note || null,
      startOffset,
      endOffset,
      createdAt: now,
    },
  }
})
