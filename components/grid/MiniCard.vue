<template>
  <!-- Horizontal thumb-left on phones, editorial card on ≥sm -->
  <CardFrame class="mini-card flex h-full flex-row p-2.5 transition-colors hover:border-rule-strong sm:flex-col sm:p-3.5">
    <div v-if="image" class="relative w-28 shrink-0 overflow-hidden rounded-[10px] border border-rule-card bg-paper-sunk sm:w-auto sm:aspect-[16/10]">
      <img
        :src="proxiedImage(image, IMAGE_WIDTH.thumb)!"
        alt=""
        class="absolute inset-0 h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        draggable="false"
        @error="failedImage = image"
      >
      <span v-if="isYouTube" class="yt-card-badge yt-card-badge--sm" aria-label="YouTube video">
        <svg class="h-2.5 w-2.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 4 20 12 7 20 7 4" />
        </svg>
      </span>
    </div>

    <div class="flex min-h-0 min-w-0 flex-1 flex-col px-3 py-1 sm:px-0.5 sm:pb-0.5" :class="image ? 'sm:pt-3' : 'sm:pt-1'">
      <HairlineRule v-if="!image" class="mb-2.5" />
      <h3
        class="font-reading text-[15px] font-medium leading-snug tracking-[-0.015em] text-ink"
        :class="image ? 'line-clamp-3' : 'line-clamp-4'"
      >{{ article.title }}</h3>
      <div v-if="primaryReason" class="mt-2 flex items-center gap-1.5 overflow-hidden">
        <span
          class="taste-pill taste-pill--compact"
          :class="{ 'taste-pill--strong': isStrong }"
          :title="primaryReason.detail || primaryReason.label"
        >
          <span v-if="isStrong" class="taste-pill-dot" aria-hidden="true" />
          <span class="truncate">{{ primaryReason.label }}</span>
        </span>
      </div>
      <div class="mt-auto min-w-0 truncate pt-3">
        <MonoLabel>
          <FeedFavicon :src="article.feedFavicon" :size="12" />
          <span class="truncate">{{ article.feedTitle }} &middot; {{ relativeDate }}</span>
        </MonoLabel>
      </div>
    </div>
  </CardFrame>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Article, TasteReason } from '~/types'
import { cardImageUrl } from '~/utils/cardData'
import { formatRelativeDate } from '~/utils/formatDate'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'
import { extractYouTubeVideoId } from '~/utils/youtube'

const props = defineProps<{ article: Article }>()

const failedImage = ref<string | null>(null)
const image = computed(() => {
  const url = cardImageUrl(props.article.imageUrl)
  return url === failedImage.value ? null : url
})
const isYouTube = computed(() => Boolean(extractYouTubeVideoId(props.article.url)))
const primaryReason = computed<TasteReason | null>(() => {
  const positive = (props.article.tasteReasons || []).find((r) => r.impact >= 0)
  if (positive) return positive
  if (props.article.alsoIn?.length) {
    const first = props.article.alsoIn[0]
    return {
      code: 'cross_source',
      label: props.article.alsoIn.length === 1 ? `Also in ${first.feedTitle}` : `In ${props.article.alsoIn.length + 1} sources`,
      impact: 0.55,
    }
  }
  if (props.article.source === 'email') return { code: 'newsletter', label: 'Newsletter', impact: 0.3 }
  return null
})
const STRONG_CODES = new Set(['cross_source', 'sfl_domain', 'sfl_topic', 'user_boost', 'feed_favorite', 'author_match'])
const isStrong = computed(() =>
  Boolean(primaryReason.value && (STRONG_CODES.has(primaryReason.value.code) || (props.article.tasteScore != null && props.article.tasteScore >= 72))),
)
const relativeDate = computed(() =>
  props.article.publishedAt ? formatRelativeDate(props.article.publishedAt) : '',
)
</script>

<style scoped>
.mini-card {
  background: var(--bg-surface);
  cursor: pointer;
}
.mini-card:hover {
  background: var(--bg-well);
}
</style>
