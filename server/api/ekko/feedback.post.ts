import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'
import { ekkoFetch } from '~/server/utils/ekko'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  if (!isPersonalUser(event, user)) return { ok: false }

  const body = await readBody(event).catch(() => ({}))
  const data = await ekkoFetch<Record<string, unknown>>(event, '/feedback', {
    method: 'POST',
    body: JSON.stringify({
      action: body?.action,
      itemKey: body?.itemKey,
      contextKey: body?.contextKey,
      bridgeId: body?.bridgeId,
      days: body?.days,
    }),
  })
  return data ?? { ok: false }
})
