/**
 * Shared state for opening the CommandPalette from both keyboard shortcuts
 * (⌘K / Ctrl+Shift+P) and the workspace sidebar's Search button.
 */
export const useCommandPalette = () => {
  const open = useState<boolean>('commandPaletteOpen', () => false)
  const initialQuery = useState<string>('commandPaletteInitialQuery', () => '')

  const openPalette = (query = '') => {
    initialQuery.value = query
    open.value = true
  }

  const closePalette = () => {
    open.value = false
  }

  return {
    open,
    initialQuery,
    openPalette,
    closePalette,
  }
}
