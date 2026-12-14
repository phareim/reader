import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'

const HANDLE_RE = /^[a-z0-9._-]{1,40}$/i

/**
 * Proxy a small 128×128 WebP portrait for a SlopCore narrator from Sleeper's
 * `reader-tts` service. Private to personal accounts; cached in the browser.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  if (!isPersonalUser(event, user)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const config = useRuntimeConfig(event)
  if (!config.ttsApiUrl || !config.ttsApiKey) {
    throw createError({ statusCode: 503, statusMessage: 'Read-aloud is not configured' })
  }

  const handle = getRouterParam(event, 'handle') || ''
  if (!HANDLE_RE.test(handle)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid voice handle' })
  }

  let res: Response
  try {
    res = await fetch(`${config.ttsApiUrl}/voices/${encodeURIComponent(handle)}/avatar`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${config.ttsApiKey}`,
      },
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Could not load voice avatar' })
  }

  if (res.status === 404) {
    throw createError({ statusCode: 404, statusMessage: 'Avatar not found' })
  }
  if (!res.ok) {
    throw createError({ statusCode: 502, statusMessage: `Avatar fetch failed (${res.status})` })
  }

  setHeader(event, 'Content-Type', res.headers.get('content-type') || 'image/webp')
  setHeader(event, 'Cache-Control', 'private, max-age=86400')
  return new Uint8Array(await res.arrayBuffer())
})
