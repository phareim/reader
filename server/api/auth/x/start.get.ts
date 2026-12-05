import { setCookie } from 'h3'
import { requireSessionUser } from '~/server/utils/auth'
import { getXOauthConfig, pkceChallenge, randomToken, xRedirectUri, X_SCOPES } from '~/server/utils/xOauth'

const isProd = () => process.env.NODE_ENV === 'production'
export const X_OAUTH_COOKIE = () => (isProd() ? '__Host-x_oauth' : 'x_oauth')

/**
 * GET /api/auth/x/start — begin the link-your-X-account OAuth2 PKCE dance.
 * Stashes state, PKCE verifier, and userId in a host-only HttpOnly cookie.
 */
export default defineEventHandler(async (event) => {
  const user = await requireSessionUser(event)
  const { clientId } = getXOauthConfig(event)

  const state = randomToken(16)
  const verifier = randomToken(32)
  const challenge = await pkceChallenge(verifier)

  setCookie(event, X_OAUTH_COOKIE(), JSON.stringify({ state, verifier, userId: user.id }), {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  const authorize = new URL('https://x.com/i/oauth2/authorize')
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: xRedirectUri(event),
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString()

  return sendRedirect(event, authorize.toString())
})
