import { H3Event, getHeader, createError } from 'h3'
import { getD1 } from '~/server/utils/cloudflare'
import { getSessionUser } from '~/server/utils/session'

export function toPublicUser(user: any) {
  return { id: user.id, email: user.email, name: user.name, image: user.image || null, family: user.family === 1 }
}

/**
 * Constant-time string comparison using SHA-256 digests so lengths and byte
 * prefixes never leak via early-exit timing. Works in Cloudflare Workers and
 * Node 22 via Web Crypto.
 */
export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder()
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ])
  const ba = new Uint8Array(da)
  const bb = new Uint8Array(db)
  let diff = 0
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i]
  }
  return diff === 0
}

/**
 * Require a `Bearer <secret>` Authorization header matching `expected` in
 * constant time. Fails closed (401) whenever `expected` is unset or empty.
 */
export async function requireBearerSecret(event: H3Event, expected: string | undefined): Promise<void> {
  const secret = (expected || '').trim()
  const auth = getHeader(event, 'authorization') || ''
  if (!secret || !(await timingSafeEqualStr(auth, `Bearer ${secret}`))) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
}

/**
 * Try to get authenticated user without throwing.
 * Returns null if not authenticated.
 */
export async function getOptionalUser(event: H3Event) {
  // Check for MCP token first
  const mcpToken = getHeader(event, 'x-mcp-token')

  if (mcpToken) {
    const db = getD1(event)
    return await db.prepare('SELECT * FROM "User" WHERE mcp_token = ?').bind(mcpToken).first()
  }

  // Fall back to session cookie
  return await getSessionUser(event)
}

/**
 * Get authenticated user from either:
 * 1. MCP token (X-MCP-Token header)
 * 2. Session cookie
 * Throws 401 if not authenticated.
 */
export async function getAuthenticatedUser(event: H3Event) {
  const user = await getOptionalUser(event)

  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  return user
}

/**
 * Require a browser session cookie (explicitly excludes X-MCP-Token).
 * Used for account-linking and OAuth endpoints that must be driven by a live user.
 */
export async function requireSessionUser(event: H3Event) {
  const user = await getSessionUser(event)
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  return user
}
