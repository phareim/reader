<template>
  <span
    class="mono-label inline-flex items-center gap-1.5 font-sans font-medium"
    :class="accent ? 'text-accent-ink' : 'text-mute'"
  ><span v-if="dash" class="lime-dot" aria-hidden="true" /><slot /></span>
</template>

<script setup lang="ts">
defineProps<{
  /** Leading lime dot — Juice's eyebrow/section marker. */
  dash?: boolean
  /** Promote to the screen's lime accent ink. */
  accent?: boolean
}>()
</script>

<style scoped>
.mono-label {
  font-size: 11.5px;
  line-height: 16px;
  letter-spacing: 0.01em;
}
</style>
