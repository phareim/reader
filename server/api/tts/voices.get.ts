import { getAuthenticatedUser } from '~/server/utils/auth'
import { isPersonalUser } from '~/server/utils/personal'

export interface TtsVoiceOption {
  id: string
  handle: string
  name: string
  firstName: string
  tagline: string
  accentColor: string
  avatarUrl: string | null
  kind: 'slopcore' | 'default'
  engine: 'chatterbox' | 'cloud' | 'magpie'
}

export const DEFAULT_VOICE_OPTION: TtsVoiceOption = {
  id: 'default',
  handle: 'default',
  name: 'Standard',
  firstName: 'Aria',
  tagline: 'Fast default reader · Magpie & OpenAI',
  accentColor: '#d4f851',
  avatarUrl: null,
  kind: 'default',
  engine: 'magpie',
}

/**
 * List available read-aloud voices. Personal accounts receive the live active
 * SlopCore cast (plus Standard) from Sleeper's `reader-tts` service; non-personal
 * accounts and unconfigured setups fall back cleanly to Standard.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const config = useRuntimeConfig(event)

  if (!config.ttsApiUrl || !config.ttsApiKey) {
    return { configured: false, studio3Live: false, voices: [DEFAULT_VOICE_OPTION] }
  }
  if (!isPersonalUser(event, user)) {
    return { configured: true, studio3Live: false, voices: [DEFAULT_VOICE_OPTION] }
  }

  try {
    const res = await fetch(`${config.ttsApiUrl}/voices`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${config.ttsApiKey}`,
      },
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) {
      return { configured: true, studio3Live: false, voices: [DEFAULT_VOICE_OPTION] }
    }
    const data = await res.json() as {
      studio3Live?: boolean
      voices?: Array<{
        id: string
        handle: string
        name: string
        firstName?: string
        tagline?: string
        accentColor?: string
        hasAvatar?: boolean
        kind?: 'slopcore' | 'default'
        engine?: 'chatterbox' | 'cloud' | 'magpie'
      }>
    }
    const rawVoices = Array.isArray(data?.voices) ? data.voices : []
    const voices: TtsVoiceOption[] = rawVoices
      .filter((v) => v && typeof v.id === 'string' && typeof v.handle === 'string')
      .map((v) => ({
        id: v.id,
        handle: v.handle,
        name: v.name || v.handle,
        firstName: v.firstName || (v.name || v.handle).split(/\s+/)[0],
        tagline: v.tagline || '',
        accentColor: v.accentColor || '#d4f851',
        avatarUrl: v.kind === 'slopcore' && v.hasAvatar
          ? `/api/tts/avatar/${encodeURIComponent(v.handle)}`
          : null,
        kind: v.kind === 'slopcore' ? 'slopcore' : 'default',
        engine: v.engine === 'chatterbox' || v.engine === 'cloud' ? v.engine : 'magpie',
      }))

    if (!voices.length) voices.push(DEFAULT_VOICE_OPTION)
    setHeader(event, 'Cache-Control', 'private, max-age=15')
    return {
      configured: true,
      studio3Live: Boolean(data?.studio3Live),
      voices,
    }
  } catch {
    return { configured: true, studio3Live: false, voices: [DEFAULT_VOICE_OPTION] }
  }
})
