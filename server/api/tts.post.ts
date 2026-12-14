import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'

/**
 * Read-aloud synthesis proxy. The gRPC Riva client and Sleeper's local
 * SlopCore/Chatterbox voice pipeline can't run on the Worker, so the
 * `reader-tts` service on Sleeper does the synthesis and this route fronts it
 * with Reader auth (session or MCP token) and the shared bearer secret.
 *
 * Default read-aloud stays open to every signed-in user. SlopCore cast voices
 * are gated to personal accounts (`NUXT_PERSONAL_EMAILS`).
 */

const MAX_CHARS = 3000
const SPEAKER_RE = /^[a-z0-9:._-]{1,64}$/i

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const config = useRuntimeConfig(event)
  if (!config.ttsApiUrl || !config.ttsApiKey) {
    throw createError({ statusCode: 503, statusMessage: 'Read-aloud is not configured' })
  }

  const body = await readBody(event).catch(() => null)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text) {
    throw createError({ statusCode: 400, statusMessage: 'text is required' })
  }
  if (text.length > MAX_CHARS) {
    throw createError({ statusCode: 413, statusMessage: `text exceeds ${MAX_CHARS} chars` })
  }

  let speaker: string | undefined
  if (body?.speaker !== undefined && body?.speaker !== null && body?.speaker !== '') {
    if (typeof body.speaker !== 'string') {
      throw createError({ statusCode: 400, statusMessage: 'speaker must be a string' })
    }
    const trimmed = body.speaker.trim()
    if (trimmed && trimmed.toLowerCase() !== 'default') {
      if (!SPEAKER_RE.test(trimmed)) {
        throw createError({ statusCode: 400, statusMessage: 'invalid speaker' })
      }
      if (!isPersonalUser(event, user)) {
        throw createError({ statusCode: 403, statusMessage: 'Custom voices are not available on this account' })
      }
      speaker = trimmed
    }
  }

  const upstreamPayload: Record<string, string> = { text }
  if (speaker) upstreamPayload.speaker = speaker

  let res: Response
  try {
    res = await fetch(`${config.ttsApiUrl}/synthesize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.ttsApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(upstreamPayload),
      // First cold Chatterbox-Turbo synthesis or longer chunk can take a few seconds; leave generous headroom.
      signal: AbortSignal.timeout(55_000),
    })
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'name' in err &&
        (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw createError({ statusCode: 504, statusMessage: 'TTS timed out' })
    }
    throw createError({ statusCode: 502, statusMessage: 'TTS network error' })
  }
  if (!res.ok) {
    throw createError({ statusCode: 502, statusMessage: `TTS failed (${res.status})` })
  }

  // Pass the upstream type & telemetry headers through: Chatterbox/OpenAI chunks
  // come back audio/mpeg, Magpie chunks audio/wav.
  setHeader(event, 'Content-Type', res.headers.get('content-type') || 'audio/wav')
  setHeader(event, 'Cache-Control', 'no-store')
  const engine = res.headers.get('x-tts-engine')
  const speakerHeader = res.headers.get('x-tts-speaker')
  const cacheHeader = res.headers.get('x-tts-cache')
  if (engine) setHeader(event, 'X-TTS-Engine', engine)
  if (speakerHeader) setHeader(event, 'X-TTS-Speaker', speakerHeader)
  if (cacheHeader) setHeader(event, 'X-TTS-Cache', cacheHeader)
  return new Uint8Array(await res.arrayBuffer())
})
