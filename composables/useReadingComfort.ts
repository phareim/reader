const SIZE_KEY = 'reader:proseSize'
const WIDTH_KEY = 'reader:columnWidth'

export type ProseSize = '16px' | '17.5px' | '19.5px'
export type ColumnWidth = '580px' | '660px'

export const PROSE_SIZES: readonly { label: string; value: ProseSize }[] = [
  { label: 'Small', value: '16px' },
  { label: 'Default', value: '17.5px' },
  { label: 'Large', value: '19.5px' },
]

export const COLUMN_WIDTHS: readonly { label: string; value: ColumnWidth }[] = [
  { label: 'Narrow', value: '580px' },
  { label: 'Wide', value: '660px' },
]

const VALID_SIZES = new Set<string>(PROSE_SIZES.map((s) => s.value))
const VALID_WIDTHS = new Set<string>(COLUMN_WIDTHS.map((w) => w.value))

function applyComfort(size: ProseSize, width: ColumnWidth) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.setProperty('--prose-size', size)
  root.style.setProperty('--measure', width)
}

/**
 * Reading comfort preferences (`Aa` popover in the article topbar):
 * prose font size and reading column width, persisted in localStorage.
 */
export const useReadingComfort = () => {
  const proseSize = useState<ProseSize>('readingProseSize', () => '17.5px')
  const columnWidth = useState<ColumnWidth>('readingColumnWidth', () => '660px')
  const hydrated = useState<boolean>('readingComfortHydrated', () => false)

  if (import.meta.client && !hydrated.value) {
    hydrated.value = true
    try {
      const storedSize = localStorage.getItem(SIZE_KEY)
      if (storedSize && VALID_SIZES.has(storedSize)) proseSize.value = storedSize as ProseSize
      const storedWidth = localStorage.getItem(WIDTH_KEY)
      if (storedWidth && VALID_WIDTHS.has(storedWidth)) columnWidth.value = storedWidth as ColumnWidth
    } catch {
      // Best-effort only
    }
    applyComfort(proseSize.value, columnWidth.value)
  }

  const setProseSize = (size: ProseSize) => {
    proseSize.value = size
    if (import.meta.client) {
      applyComfort(proseSize.value, columnWidth.value)
      try { localStorage.setItem(SIZE_KEY, size) } catch {}
    }
  }

  const setColumnWidth = (width: ColumnWidth) => {
    columnWidth.value = width
    if (import.meta.client) {
      applyComfort(proseSize.value, columnWidth.value)
      try { localStorage.setItem(WIDTH_KEY, width) } catch {}
    }
  }

  return {
    proseSize: readonly(proseSize),
    columnWidth: readonly(columnWidth),
    setProseSize,
    setColumnWidth,
  }
}
