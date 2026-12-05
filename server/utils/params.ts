import type { H3Event } from 'h3'

/**
 * Parse a required positive integer route param, throwing 400 if absent or invalid.
 */
export function requirePositiveIntParam(event: H3Event, name = 'id', label = 'ID'): number {
  const raw = getRouterParam(event, name) ?? event.context.params?.[name] ?? ''
  if (!/^\d+$/.test(String(raw))) {
    throw createError({
      statusCode: 400,
      statusMessage: `Invalid ${label}`,
    })
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw createError({
      statusCode: 400,
      statusMessage: `Invalid ${label}`,
    })
  }
  return value
}
