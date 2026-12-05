import { ref, watch, onUnmounted, type Ref } from 'vue'

export interface ArticleSearchHit {
  id: number
  feedId: number
  feedTitle: string
  title: string
  url: string | null
  summary: string | null
  imageUrl: string | null
  publishedAt: string | null
  isRead: boolean
  snippet: string
}

/**
 * Debounced, sequence-guarded full-text search against GET /api/search.
 */
export function useArticleSearch(
  query: Ref<string>,
  opts: { limit?: number; debounceMs?: number; enabled?: Ref<boolean> } = {},
) {
  const limit = opts.limit
  const debounceMs = opts.debounceMs ?? 250

  const results = ref<ArticleSearchHit[]>([])
  const searching = ref(false)
  const settled = ref(false)

  let timer: ReturnType<typeof setTimeout> | null = null
  let seq = 0

  function reset() {
    if (timer) { clearTimeout(timer); timer = null }
    seq++
    results.value = []
    searching.value = false
    settled.value = false
  }

  async function run() {
    const term = query.value.trim()
    if (term.length < 2 || (opts.enabled && !opts.enabled.value)) return
    const mySeq = ++seq
    searching.value = true
    try {
      const params: Record<string, string | number> = { q: term }
      if (limit) params.limit = limit
      const res = await $fetch<{ results: ArticleSearchHit[] }>('/api/search', { params })
      if (mySeq !== seq) return
      results.value = res.results
      settled.value = true
    } catch {
      if (mySeq === seq) {
        results.value = []
        settled.value = true
      }
    } finally {
      if (mySeq === seq) searching.value = false
    }
  }

  watch(
    () => [query.value, opts.enabled ? opts.enabled.value : true] as const,
    ([raw, enabled]) => {
      if (timer) clearTimeout(timer)
      const term = raw.trim()
      if (!enabled || term.length < 2) {
        results.value = []
        settled.value = false
        searching.value = false
        return
      }
      timer = setTimeout(run, debounceMs)
    },
  )

  onUnmounted(() => {
    if (timer) clearTimeout(timer)
    seq++
  })

  return {
    results,
    searching,
    settled,
    reset,
  }
}
