import { getD1 } from '~/server/utils/cloudflare'
import { requireBearerSecret } from '~/server/utils/auth'
import { sweepUnreadDuplicates } from '~/server/utils/dedupe'
import { trainAndSaveTasteProfile } from '~/server/utils/tasteProfile'

/**
 * POST /api/internal/train-taste — scheduled cron endpoint (Bearer
 * NUXT_CRON_KEY, scripts/train-taste.mjs + reader-train-taste.timer).
 *
 * For every user who owns at least one feed:
 * 1. Folds unread cross-source duplicates across RSS, Found, and newsletters.
 * 2. Retrains the transparent personal taste model from Reader signals + SFL.
 * 3. Batch-scores unread canonical articles so the morning feed stays fresh.
 */
export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  await requireBearerSecret(event, config.cronKey)

  const db = getD1(event)
  const usersRes = await db.prepare(
    `
    SELECT DISTINCT u.id, u.email
    FROM "User" u
    JOIN "Feed" f ON f.user_id = u.id
    `,
  ).all()

  const users = (usersRes.results || []) as Array<{ id: string; email: string | null }>
  const results: Array<{
    userId: string
    scored: number
    groupsFolded: number
    duplicatesFolded: number
    sflSaves: number
    totalExamples: number
    error?: string
  }> = []

  for (const user of users) {
    try {
      const dedupe = await sweepUnreadDuplicates(event, user.id)
      const { profile, scoredCount } = await trainAndSaveTasteProfile(event, user, {
        scoreUnread: true,
        maxScoreArticles: 1500,
      })
      results.push({
        userId: user.id,
        scored: scoredCount,
        groupsFolded: dedupe.groupsFolded,
        duplicatesFolded: dedupe.duplicatesFolded,
        sflSaves: profile.stats.sflSaves,
        totalExamples: profile.stats.totalExamples,
      })
    } catch (err: any) {
      results.push({
        userId: user.id,
        scored: 0,
        groupsFolded: 0,
        duplicatesFolded: 0,
        sflSaves: 0,
        totalExamples: 0,
        error: String(err?.message || err).slice(0, 300),
      })
    }
  }

  return {
    users: users.length,
    scored: results.reduce((sum, r) => sum + r.scored, 0),
    duplicatesFolded: results.reduce((sum, r) => sum + r.duplicatesFolded, 0),
    results,
  }
})
