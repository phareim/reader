<template>
  <CardFrame class="article-card flex h-full flex-col">
    <header class="shrink-0 px-5 pt-5 sm:px-6 sm:pt-6">
      <div class="flex items-center justify-between gap-3">
        <MonoLabel dash class="min-w-0 truncate text-ink">
          <FeedFavicon :src="article.feedFavicon" :size="14" />
          <span class="truncate">{{ article.feedTitle }}</span>
        </MonoLabel>
        <MonoLabel class="shrink-0">{{ relativeDate }}</MonoLabel>
      </div>
      <h2 class="article-card-title mt-3 font-reading font-medium text-ink">{{ article.title }}</h2>
      <HairlineRule class="mt-4" />
    </header>

    <div v-if="image" class="article-card-image relative mx-5 mt-4 overflow-hidden rounded-[12px] border border-rule-card bg-paper-sunk sm:mx-6">
      <img
        :src="proxiedImage(image, IMAGE_WIDTH.full)!"
        alt=""
        class="absolute inset-0 h-full w-full object-cover"
        decoding="async"
        referrerpolicy="no-referrer"
        :fetchpriority="priority ? 'high' : 'low'"
        draggable="false"
        @error="failedImage = image"
      >
    </div>

    <div class="flex min-h-0 flex-1 flex-col px-5 py-4 sm:px-6 sm:pb-5">
      <p
        class="excerpt-clamp min-h-0 font-reading text-[15.5px] font-light leading-[1.68] text-body sm:text-[16.5px]"
        :class="image ? 'excerpt-clamp--with-image' : 'excerpt-clamp--full'"
      >{{ excerptText }}</p>
      <div v-if="minutes" class="mt-auto shrink-0 pt-3">
        <MonoLabel>{{ minutes }} min read</MonoLabel>
      </div>
    </div>
  </CardFrame>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Article } from '~/types'
import { cardImageUrl, excerpt, readingTimeMinutes } from '~/utils/cardData'
import { formatRelativeDate } from '~/utils/formatDate'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'

const props = defineProps<{ article: Article; priority?: boolean }>()
const failedImage = ref<string | null>(null)
const image = computed(() => {
  const url = cardImageUrl(props.article.imageUrl)
  return url === failedImage.value ? null : url
})
const excerptText = computed(() =>
  excerpt(props.article.content || props.article.summary, 600),
)
const minutes = computed(() => readingTimeMinutes(props.article.content))
const relativeDate = computed(() =>
  props.article.publishedAt ? formatRelativeDate(props.article.publishedAt) : '',
)
</script>

<style scoped>
.article-card {
  background: var(--bg-well);
  border-color: var(--rule-card);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
}

.article-card-title {
  font-size: 24px;
  line-height: 1.24;
  letter-spacing: -0.025em;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.excerpt-clamp {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.article-card-image {
  flex: 0 1 34%;
  min-height: 4.5rem;
  max-height: 17rem;
}

@media (min-width: 640px) {
  .article-card-title {
    font-size: 27px;
  }
}

@media (min-height: 700px) {
  .excerpt-clamp--full { -webkit-line-clamp: 7; }
  .excerpt-clamp--with-image { -webkit-line-clamp: 5; }
}

@media (min-height: 850px) {
  .excerpt-clamp--full { -webkit-line-clamp: 10; }
  .excerpt-clamp--with-image { -webkit-line-clamp: 7; }
}

@media (max-height: 699px) {
  .article-card-title { -webkit-line-clamp: 3; }
  .article-card-image { flex-basis: 25%; }
}
</style>
