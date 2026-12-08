import { getAuthenticatedUser } from '~/server/utils/auth'
import { sweepUnreadDuplicates } from '~/server/utils/dedupe'
import { trainAndSaveTasteProfile } from '~/server/utils/tasteProfile'

/**
 * POST /api/taste/retrain — user-triggered retrain & cross-source dedup sweep.
 * Sweeps unread duplicates across all feeds, trains the transparent personal
 * taste model from Reader history + SFL saves, and scores unread articles.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const dedupe = await sweepUnreadDuplicates(event, user.id)
  const { profile, scoredCount } = await trainAndSaveTasteProfile(event, user, {
    scoreUnread: true,
    maxScoreArticles: 1500,
  })

  return {
    success: true,
    trainedAt: profile.trainedAt,
    stats: profile.stats,
    scoredCount,
    groupsFolded: dedupe.groupsFolded,
    duplicatesFolded: dedupe.duplicatesFolded,
  }
})
