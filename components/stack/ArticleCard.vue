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
      <div v-if="visibleReasons.length" class="mt-2.5 flex flex-wrap items-center gap-1.5" aria-label="Why this surfaced">
        <span
          v-for="reason in visibleReasons"
          :key="reason.code + reason.label"
          class="taste-pill"
          :class="{ 'taste-pill--strong': isStrongReason(reason) }"
          :title="reasonTooltip(reason)"
        >
          <span v-if="isStrongReason(reason)" class="taste-pill-dot" aria-hidden="true" />
          <span class="truncate">{{ reason.label }}</span>
        </span>
      </div>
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
      <span v-if="isYouTube" class="yt-card-badge" aria-label="YouTube video">
        <svg class="h-3 w-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 4 20 12 7 20 7 4" />
        </svg>
        <span>Video</span>
      </span>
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
import type { Article, TasteReason } from '~/types'
import { cardImageUrl, excerpt, readingTimeMinutes } from '~/utils/cardData'
import { formatRelativeDate } from '~/utils/formatDate'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'
import { extractYouTubeVideoId } from '~/utils/youtube'

const props = defineProps<{ article: Article; priority?: boolean }>()
const failedImage = ref<string | null>(null)
const image = computed(() => {
  const url = cardImageUrl(props.article.imageUrl)
  return url === failedImage.value ? null : url
})
const isYouTube = computed(() => Boolean(extractYouTubeVideoId(props.article.url)))
const visibleReasons = computed<TasteReason[]>(() => {
  const reasons = (props.article.tasteReasons || []).filter((r) => r.impact >= 0)
  if (reasons.length > 0) return reasons.slice(0, 2)
  // Fall back cleanly to capture-origin badges even before first taste training
  const fallback: TasteReason[] = []
  if (props.article.alsoIn?.length) {
    const first = props.article.alsoIn[0]
    fallback.push({
      code: 'cross_source',
      label: props.article.alsoIn.length === 1 ? `Also in ${first.feedTitle}` : `In ${props.article.alsoIn.length + 1} sources`,
      impact: 0.55,
    })
  }
  if (props.article.source === 'email') {
    fallback.push({ code: 'newsletter', label: 'Newsletter', impact: 0.3 })
  }
  if (isYouTube.value && fallback.length < 2) {
    fallback.push({ code: 'video', label: 'YouTube', impact: 0.15 })
  }
  return fallback.slice(0, 2)
})
const STRONG_CODES = new Set(['cross_source', 'sfl_domain', 'sfl_topic', 'user_boost', 'feed_favorite', 'author_match'])
function isStrongReason(r: TasteReason): boolean {
  return STRONG_CODES.has(r.code) || (props.article.tasteScore != null && props.article.tasteScore >= 72)
}
function reasonTooltip(r: TasteReason): string {
  const parts: string[] = []
  if (r.detail) parts.push(r.detail)
  if (props.article.tasteScore != null) parts.push(`Taste score ${Math.round(props.article.tasteScore)}/100`)
  return parts.join(' · ') || r.label
}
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
