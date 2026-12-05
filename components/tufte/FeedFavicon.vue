<template>
  <img
    v-if="src && !failed"
    :src="directFaviconUrl(src)!"
    alt=""
    aria-hidden="true"
    class="feed-favicon"
    :style="{ width: `${size}px`, height: `${size}px` }"
    loading="lazy"
    draggable="false"
    @error="failed = true"
  />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { directFaviconUrl } from '~/utils/imageProxy'

const props = withDefaults(defineProps<{
  src?: string | null
  size?: number
}>(), { size: 14 })

const failed = ref(false)
watch(() => props.src, () => { failed.value = false })
</script>

<style scoped>
.feed-favicon {
  display: inline-block;
  vertical-align: -0.15em;
  flex-shrink: 0;
  border-radius: 3px;
}
</style>
