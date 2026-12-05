<template>
  <footer class="article-end">
    <div class="end-actions">
      <button
        class="btn-primary"
        :class="{ done: markingRead }"
        type="button"
        :disabled="markingRead"
        aria-label="Mark as read"
        @click="emit('markRead')"
      >
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
        <span>{{ markingRead ? 'Marking…' : 'Mark as read' }}</span>
      </button>

      <div class="end-secondary">
        <button
          class="btn-subtle"
          :class="{ active: saved }"
          type="button"
          :aria-label="saved ? 'Saved to Shelf' : 'Save to Shelf'"
          @click="emit('toggleSave')"
        >
          <svg class="ico" viewBox="0 0 24 24" :fill="saved ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 4h12v16l-6-4-6 4V4z" />
          </svg>
          <span>{{ saved ? 'Saved to Shelf' : 'Save to Shelf' }}</span>
        </button>

        <button
          class="btn-subtle"
          :class="{ active: goodRead }"
          type="button"
          :aria-label="goodRead ? 'Unmark good read' : 'Mark as a good read'"
          @click="emit('toggleGoodRead')"
        >
          <svg class="ico" viewBox="0 0 24 24" :fill="goodRead ? 'currentColor' : 'none'" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8l-5.8 3 1.1-6.4L2.6 9.8l6.5-.9z" />
          </svg>
          <span class="hidden sm:inline">Good read</span>
        </button>

        <template v-if="articleUrl">
          <button
            class="btn-subtle px-2.5"
            type="button"
            title="Share on X"
            aria-label="Share on X"
            @click="emit('share', 'x')"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
            </svg>
          </button>
          <button
            class="btn-subtle px-2.5"
            type="button"
            title="Share on Threads"
            aria-label="Share on Threads"
            @click="emit('share', 'threads')"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.59 12c.026 3.086.717 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.331-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.32.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z" />
            </svg>
          </button>
        </template>
      </div>
    </div>

    <NuxtLink
      v-if="nextArticle"
      :to="`/article/${nextArticle.id}`"
      replace
      class="up-next"
    >
      <div class="up-next-body">
        <div class="up-next-eyebrow">
          <span class="lime-dot" />
          <span>Up next in Deck</span>
        </div>
        <div class="up-next-title">{{ nextArticle.title }}</div>
        <div class="up-next-meta">
          {{ nextArticle.feedTitle }}<template v-if="nextMinutes"> · {{ nextMinutes }} min read</template>
        </div>
      </div>
      <img
        v-if="nextThumb"
        class="up-next-thumb"
        :src="proxiedImage(nextThumb, IMAGE_WIDTH.thumb)!"
        alt=""
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        @error="thumbFailed = true"
      >
    </NuxtLink>
  </footer>
</template>

<script setup lang="ts">
import type { Article } from '~/types'
import { cardImageUrl } from '~/utils/cardData'
import { readingMinutes } from '~/utils/routes'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'

const props = defineProps<{
  markingRead: boolean
  saved: boolean
  goodRead: boolean
  articleUrl?: string | null
  nextArticle?: Article | null
}>()

const emit = defineEmits<{
  markRead: []
  toggleSave: []
  toggleGoodRead: []
  share: [target: 'x' | 'threads']
}>()

const thumbFailed = ref(false)
watch(() => props.nextArticle?.id, () => { thumbFailed.value = false })

const nextThumb = computed(() => {
  if (thumbFailed.value || !props.nextArticle?.imageUrl) return null
  return cardImageUrl(props.nextArticle.imageUrl)
})

const nextMinutes = computed(() =>
  readingMinutes(props.nextArticle?.content || props.nextArticle?.summary),
)
</script>

<style scoped>
.article-end {
  margin-top: 56px;
  padding-top: 32px;
  border-top: 1px solid var(--rule-main);
}

.end-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 32px;
}

.end-secondary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
