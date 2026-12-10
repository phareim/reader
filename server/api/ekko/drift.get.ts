import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'
import { ekkoFetch } from '~/server/utils/ekko'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  if (!isPersonalUser(event, user)) return { slot: null, bridge: null, gem: null, lingering: null }

  const q = getQuery(event)
  const offset = Math.max(0, Math.min(30, Number(q.offset) || 0))
  const data = await ekkoFetch<Record<string, unknown>>(
    event,
    `/drift?surface=reader&offset=${offset}`,
    { method: 'GET' },
  )
  return data ?? { slot: null, bridge: null, gem: null, lingering: null }
})
