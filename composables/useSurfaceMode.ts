/**
 * Morning / curated surfacing preference (`For you` vs `All`) for the Deck and
 * Topic rooms. Persisted in localStorage; defaults to `morning` so the
 * entrance opens onto your personal taste picks once a TasteProfile exists.
 */

export type SurfaceMode = 'morning' | 'all'

const STORAGE_KEY = 'reader:surfaceMode'

export const useSurfaceMode = () => {
  const surfaceMode = useState<SurfaceMode>('surfaceMode', () => 'morning')
  const hydrated = useState<boolean>('surfaceModeHydrated', () => false)

  if (import.meta.client && !hydrated.value) {
    hydrated.value = true
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === 'morning' || saved === 'all') {
        surfaceMode.value = saved
      }
    } catch {
      // ignore storage failures (private browsing)
    }
  }

  const setSurfaceMode = (mode: SurfaceMode) => {
    if (mode !== 'morning' && mode !== 'all') return
    surfaceMode.value = mode
    if (import.meta.client) {
      try {
        localStorage.setItem(STORAGE_KEY, mode)
      } catch {
        // ignore storage failures
      }
    }
  }

  return {
    surfaceMode: readonly(surfaceMode),
    setSurfaceMode,
  }
}
