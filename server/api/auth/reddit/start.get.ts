import { setCookie } from 'h3'
import { requireSessionUser } from '~/server/utils/auth'
import { getRedditOauthConfig, redditRedirectUri, REDDIT_SCOPES } from '~/server/utils/redditOauth'
import { randomToken } from '~/server/utils/xOauth'

const isProd = () => process.env.NODE_ENV === 'production'
const cookieName = () => (isProd() ? '__Host-reddit_oauth' : 'reddit_oauth')

/**
 * GET /api/auth/reddit/start — begin the link-your-Reddit-account OAuth2 dance.
 * Stashes state and userId in a host-only HttpOnly cookie.
 */
export default defineEventHandler(async (event) => {
  const user = await requireSessionUser(event)
  const { clientId } = getRedditOauthConfig(event)

  const state = randomToken(16)
  setCookie(event, cookieName(), JSON.stringify({ state, userId: user.id }), {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  const authorize = new URL('https://www.reddit.com/api/v1/authorize')
  authorize.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    state,
    redirect_uri: redditRedirectUri(event),
    duration: 'permanent',
    scope: REDDIT_SCOPES,
  }).toString()

  return sendRedirect(event, authorize.toString())
})
