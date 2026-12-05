import { ref, onUnmounted } from 'vue'

/**
 * Timed undo toast state shared by CardStack, ArticleGrid, and Shelf.
 */
export function useUndoTimer(timeoutMs = 5000) {
  const undoVisible = ref(false)
  const undoLabel = ref('')
  let timer: ReturnType<typeof setTimeout> | null = null

  function showUndo(label: string) {
    undoLabel.value = label
    undoVisible.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      undoVisible.value = false
      timer = null
    }, timeoutMs)
  }

  function hideUndo() {
    undoVisible.value = false
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  onUnmounted(() => {
    if (timer) clearTimeout(timer)
  })

  return {
    undoVisible,
    undoLabel,
    showUndo,
    hideUndo,
  }
}
