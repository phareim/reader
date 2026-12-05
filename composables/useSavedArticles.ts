export const useSavedArticles = () => {
  const savedArticleIds = useState<Set<number>>('savedArticleIds', () => new Set())
  const loading = useState<boolean>('savedArticlesLoading', () => false)
  const error = useState<string | null>('savedArticlesError', () => null)
  const loaded = useState<boolean>('savedArticlesLoaded', () => false)

  const isSaved = (articleId: number) => {
    return savedArticleIds.value.has(articleId)
  }

  const fetchSavedArticleIds = async () => {
    loading.value = true
    error.value = null

    try {
      const response = await $fetch<{ ids: number[] }>('/api/saved-articles', {
        params: { fields: 'ids' }
      })
      savedArticleIds.value = new Set(response.ids)
      loaded.value = true
    } catch (err: any) {
      error.value = err.message || 'Failed to fetch saved articles'
      console.error('Error fetching saved articles:', err)
    } finally {
      loading.value = false
    }
  }

  // For surfaces that only read saved state (the reader): reuse the set the
  // deck already loaded this session instead of refetching on every open.
  const ensureSavedArticleIds = async () => {
    if (!loaded.value) await fetchSavedArticleIds()
  }

  const saveArticle = async (articleId: number) => {
    // Optimistic update — replace Set to trigger Vue reactivity
    savedArticleIds.value = new Set([...savedArticleIds.value, articleId])

    try {
      await $fetch(`/api/articles/${articleId}/save`, {
        method: 'POST'
      })
    } catch (err: any) {
      // Revert on error
      const reverted = new Set(savedArticleIds.value)
      reverted.delete(articleId)
      savedArticleIds.value = reverted
      error.value = err.message || 'Failed to save article'
      throw err
    }
  }

  const unsaveArticle = async (articleId: number) => {
    // Optimistic update — replace Set to trigger Vue reactivity
    const updated = new Set(savedArticleIds.value)
    updated.delete(articleId)
    savedArticleIds.value = updated

    try {
      await $fetch(`/api/articles/${articleId}/save`, {
        method: 'DELETE'
      })
    } catch (err: any) {
      // Revert on error
      savedArticleIds.value = new Set([...savedArticleIds.value, articleId])
      error.value = err.message || 'Failed to unsave article'
      throw err
    }
  }

  const toggleSave = async (articleId: number) => {
    if (isSaved(articleId)) {
      await unsaveArticle(articleId)
    } else {
      await saveArticle(articleId)
    }
  }

  const resetSavedArticles = () => {
    savedArticleIds.value = new Set()
    loaded.value = false
    error.value = null
  }

  return {
    savedArticleIds: readonly(savedArticleIds),
    loading: readonly(loading),
    error: readonly(error),
    isSaved,
    fetchSavedArticleIds,
    ensureSavedArticleIds,
    saveArticle,
    unsaveArticle,
    toggleSave,
    resetSavedArticles
  }
}
