import { z } from 'zod'
import { getAuthenticatedUser } from '~/server/utils/auth'
import { saveTasteOverrides } from '~/server/utils/tasteProfile'

const overridesSchema = z.object({
  morningThreshold: z.number().min(20).max(85).optional(),
  overrides: z.object({
    boostFeeds: z.array(z.number().int().positive()).max(100).optional(),
    muteFeeds: z.array(z.number().int().positive()).max(100).optional(),
    boostKeywords: z.array(z.string().min(2).max(48)).max(100).optional(),
    muteKeywords: z.array(z.string().min(2).max(48)).max(100).optional(),
  }).optional(),
})

/**
 * PATCH /api/taste/overrides — save manual feed/keyword boosts/mutes and/or
 * the morning surfacing cutoff, then immediately rescore unread articles.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const body = await readBody(event)
  const parsed = overridesSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid taste overrides payload',
      data: parsed.error.issues,
    })
  }

  const { profile, scoredCount } = await saveTasteOverrides(event, user, parsed.data)

  return {
    success: true,
    morningThreshold: profile.morningThreshold,
    overrides: profile.overrides,
    scoredCount,
  }
})
