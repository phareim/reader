import { getCookie, deleteCookie, getQuery } from 'h3'
import { getSessionUser } from '~/server/utils/session'
import { exchangeRedditCode, redditRedirectUri, REDDIT_UA } from '~/server/utils/redditOauth'
import { upsertLinkedSource } from '~/server/utils/linkedSources'

const isProd = () => process.env.NODE_ENV === 'production'
const cookieName = () => (isProd() ? '__Host-reddit_oauth' : 'reddit_oauth')

/**
 * GET /api/auth/reddit/callback — verifies state + userId binding against the
 * host-only OAuth cookie, exchanges the code, and upserts LinkedSource.
 */
export default defineEventHandler(async (event) => {
  const back = (q: string) => sendRedirect(event, `/sources?${q}`)

  const user = await getSessionUser(event)
  if (!user) return sendRedirect(event, '/login?redirect=/sources')

  const q = getQuery(event)
  const name = cookieName()
  const cookieRaw = getCookie(event, name)
  deleteCookie(event, name, { path: '/', secure: isProd() })

  if (q.error || !q.code) return back('error=reddit')

  let stash: { state?: string; userId?: string } = {}
  try {
    stash = JSON.parse(cookieRaw || '{}')
  } catch {}
  if (!stash.state || stash.state !== q.state || stash.userId !== user.id) {
    console.error('Reddit callback: state or user mismatch on OAuth cookie')
    return back('error=reddit')
  }

  try {
    const token = await exchangeRedditCode(event, String(q.code), redditRedirectUri(event))
    if (!token.ok) {
      console.error('Reddit callback:', token.error)
      return back('error=reddit')
    }

    const meRes = await fetch('https://oauth.reddit.com/api/v1/me', {
      headers: { Authorization: `Bearer ${token.access_token}`, 'User-Agent': REDDIT_UA },
      signal: AbortSignal.timeout(10_000),
    })
    const me: any = await meRes.json().catch(() => ({}))
    if (!meRes.ok || !me.name) {
      console.error('Reddit callback: /api/v1/me failed', meRes.status)
      return back('error=reddit')
    }

    await upsertLinkedSource(event, {
      userId: user.id,
      source: 'reddit',
      externalId: me.name,
      handle: me.name,
      credentials: {
        access_token: token.access_token,
        refresh_token: token.refresh_token,
        obtained_at: token.obtained_at,
        expires_in: token.expires_in,
      },
    })

    return back('linked=reddit')
  } catch (error: any) {
    console.error('Reddit callback failed:', error)
    return back('error=reddit')
  }
})
