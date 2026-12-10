import type { H3Event } from 'h3'

export async function ekkoFetch<T>(
  event: H3Event,
  path: string,
  init: RequestInit = {},
  timeoutMs = 4500,
): Promise<T | null> {
  const config = useRuntimeConfig(event)
  if (!config.ekkoUrl || !config.ekkoKey) return null
  const baseUrl = String(config.ekkoUrl).replace(/\/$/, '')
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.ekkoKey}`,
        'Content-Type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}
