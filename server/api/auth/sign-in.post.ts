import { getD1 } from '~/server/utils/cloudflare'
import { requireJson } from '~/server/utils/requireJson'
import { verifyPassword } from '~/server/utils/password'
import { createSession } from '~/server/utils/session'
import { toPublicUser } from '~/server/utils/auth'
import { assertNotRateLimited, assertAddressNotRateLimited, recordFailedAttempt, clearAttempts } from '~/server/utils/authRateLimit'

// Dummy PBKDF2 target (16-byte salt : 32-byte hash) evaluated when an account
// does not exist so unknown-email responses match real verification latency.
const DUMMY_PASSWORD_HASH =
  '000102030405060708090a0b0c0d0e0f:000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'

export default defineEventHandler(async (event) => {
  requireJson(event)
  const body = await readBody(event)
  const password = typeof body?.password === 'string' ? body.password : ''
  // Trimmed before lookup, like sign-up stores it; a non-string is a 400.
  const email = typeof body?.email === 'string' ? body.email.trim() : ''

  if (!email || !password) {
    throw createError({ statusCode: 400, statusMessage: 'Email and password are required' })
  }

  const db = getD1(event)
  await assertNotRateLimited(event, db, email)
  // Secondary spray cap (30/10m per IP) stops credential stuffing across emails
  // without letting 10 sign-up invite failures on a shared NAT lock out sign-in.
  await assertAddressNotRateLimited(event, db, 30)

  const user = await db.prepare('SELECT * FROM "User" WHERE email = ?').bind(email).first() as any

  if (!user || !user.password_hash) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH)
    await recordFailedAttempt(event, db, email)
    throw createError({ statusCode: 401, statusMessage: 'Invalid email or password' })
  }

  const valid = await verifyPassword(password, user.password_hash)
  if (!valid) {
    await recordFailedAttempt(event, db, email)
    throw createError({ statusCode: 401, statusMessage: 'Invalid email or password' })
  }

  await clearAttempts(db, email)
  await createSession(event, user.id)

  return { user: toPublicUser(user) }
})
