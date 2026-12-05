import { defineEventHandler, getQuery, getRequestURL } from 'h3'
import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'

/**
 * GET /api/user/mcp-config?repoPath=/path/to/repo
 * Get MCP token status and generate Claude Desktop config template.
 * Never re-discloses the plaintext `mcp_token` — raw tokens are shown only
 * once in the `POST /api/user/mcp-token` creation response.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const db = getD1(event)
  const query = getQuery(event)
  const repoPath = query.repoPath as string | undefined

  const userData = await db.prepare(
    `
    SELECT mcp_token IS NOT NULL AS has_token, mcp_token_created_at
    FROM "User"
    WHERE id = ?
    `
  ).bind(user.id).first() as { has_token: number; mcp_token_created_at: string | null } | null

  const url = getRequestURL(event)
  if (url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(url.hostname)) {
    url.protocol = 'https:'
  }
  const appUrl = url.origin

  const hasToken = !!userData?.has_token
  let mcpConfig = null
  if (hasToken && repoPath) {
    mcpConfig = {
      mcpServers: {
        'the-librarian': {
          command: 'node',
          args: [
            `${repoPath}/node_modules/.bin/tsx`,
            `${repoPath}/mcp-server/index.ts`
          ],
          env: {
            READER_API_URL: appUrl,
            MCP_TOKEN: '<YOUR_MCP_TOKEN>'
          }
        }
      }
    }
  }

  return {
    hasToken,
    tokenCreatedAt: userData?.mcp_token_created_at ?? null,
    appUrl,
    repoPath,
    config: mcpConfig
  }
})
