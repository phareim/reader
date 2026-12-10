import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'
import { ekkoFetch } from '~/server/utils/ekko'

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  if (!isPersonalUser(event, user)) return { echoes: [] }

  const body = await readBody(event).catch(() => ({}))
  const articleId = body?.articleId != null ? String(body.articleId) : null
  const data = await ekkoFetch<{ echoes: unknown[] }>(event, '/echoes', {
    method: 'POST',
    body: JSON.stringify({
      contextKey: articleId ? `reader:a:${articleId}` : null,
      source: 'reader',
      sourceId: articleId,
      url: typeof body?.url === 'string' ? body.url : null,
      title: String(body?.title ?? '').slice(0, 220),
      text: String(body?.text ?? '').slice(0, 3200),
      tags: Array.isArray(body?.tags) ? body.tags.slice(0, 12) : [],
      limit: 3,
    }),
  })
  return data ?? { echoes: [] }
})
