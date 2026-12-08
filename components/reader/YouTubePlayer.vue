<template>
  <figure class="yt-player">
    <div v-if="playing" class="yt-player-frame">
      <iframe
        :src="embedUrl"
        :title="title || 'YouTube video'"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"
      />
    </div>
    <button
      v-else
      type="button"
      class="yt-player-poster"
      :aria-label="`Play ${title || 'YouTube video'}`"
      @click="playing = true"
    >
      <img
        :src="proxiedImage(resolvedPoster, IMAGE_WIDTH.full)!"
        alt=""
        decoding="async"
        fetchpriority="high"
        referrerpolicy="no-referrer"
      >
      <span class="yt-player-scrim" aria-hidden="true" />
      <span class="yt-play-pill">
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <polygon points="7 4 20 12 7 20 7 4" />
        </svg>
        <span>Play video</span>
      </span>
    </button>
    <figcaption class="yt-player-bar">
      <span class="text-xs text-mute">Privacy-enhanced embed (loads only on play)</span>
      <a
        :href="watchUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="text-xs text-ink transition-colors hover:text-accent-ink"
      >Open on YouTube ↗</a>
    </figcaption>
  </figure>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { IMAGE_WIDTH, proxiedImage } from '~/utils/imageProxy'
import { youtubeEmbedUrl, youtubeThumbnailUrl } from '~/utils/youtube'

const props = defineProps<{
  videoId: string
  title?: string | null
  posterUrl?: string | null
  watchUrl: string
}>()

const playing = ref(false)
const resolvedPoster = computed(() => props.posterUrl || youtubeThumbnailUrl(props.videoId))
const embedUrl = computed(() => youtubeEmbedUrl(props.videoId, { autoplay: true }))
</script>
