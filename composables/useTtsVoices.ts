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

export const DEFAULT_TTS_VOICE: TtsVoiceOption = {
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

const VOICE_STORAGE_KEY = 'reader:ttsVoice'
const REFRESH_TTL_MS = 25_000

/**
 * Shared narrator voice catalog + persisted preferred narrator across article
 * navigations. Fetches live SlopCore cast + Studio 3 status from `/api/tts/voices`.
 */
export function useTtsVoices() {
  const voices = useState<TtsVoiceOption[]>('tts:voices', () => [DEFAULT_TTS_VOICE])
  const studio3Live = useState<boolean>('tts:studio3Live', () => false)
  const loadingVoices = useState<boolean>('tts:loadingVoices', () => false)
  const loadedAt = useState<number>('tts:loadedAt', () => 0)
  const selectedVoiceId = useState<string>('tts:selectedVoiceId', () => loadStoredVoiceId())

  function loadStoredVoiceId(): string {
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem(VOICE_STORAGE_KEY)
        if (stored && stored.trim()) return stored.trim()
      }
    } catch {
      // Best-effort persistence only
    }
    return ''
  }

  function selectVoice(id: string) {
    selectedVoiceId.value = id
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(VOICE_STORAGE_KEY, id)
      }
    } catch {
      // Best-effort persistence only
    }
  }

  const selectedVoice = computed<TtsVoiceOption>(() => {
    const id = selectedVoiceId.value
    if (id) {
      const found = voices.value.find((v) => v.id === id || v.handle === id)
      if (found) return found
    }
    return voices.value[0] || DEFAULT_TTS_VOICE
  })

  async function ensureVoices(force = false): Promise<TtsVoiceOption[]> {
    const fresh = loadedAt.value > 0 && Date.now() - loadedAt.value < REFRESH_TTL_MS
    if (!force && fresh && voices.value.length > 0) return voices.value
    if (loadingVoices.value) return voices.value

    loadingVoices.value = true
    try {
      const data = await $fetch<{ studio3Live?: boolean; voices?: TtsVoiceOption[] }>('/api/tts/voices')
      if (Array.isArray(data?.voices) && data.voices.length > 0) {
        voices.value = data.voices
      }
      studio3Live.value = Boolean(data?.studio3Live)
      loadedAt.value = Date.now()
      // If user hasn't picked a voice yet and SlopCore cast is available, default to the lead cast member.
      if (!selectedVoiceId.value && voices.value.length > 0) {
        selectedVoiceId.value = voices.value[0].id
      }
    } catch {
      if (!voices.value.length) voices.value = [DEFAULT_TTS_VOICE]
    } finally {
      loadingVoices.value = false
    }
    return voices.value
  }

  return {
    voices,
    studio3Live,
    loadingVoices,
    selectedVoiceId,
    selectedVoice,
    selectVoice,
    ensureVoices,
  }
}
