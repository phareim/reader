<template>
  <button
    type="button"
    class="action-label select-none"
    :class="accent ? 'btn-primary' : 'btn-subtle'"
    :disabled="disabled"
    @click="emit('click')"
  >
    <span v-if="$slots.icon" class="inline-flex items-center justify-center gap-1.5 sm:hidden" aria-hidden="true">
      <slot name="icon" />
      <span v-if="$slots.compact"><slot name="compact" /></span>
    </span>
    <span :class="$slots.icon ? 'hidden sm:inline-flex items-center gap-1.5' : 'inline-flex items-center gap-1.5'">
      <span v-if="$slots.icon" class="inline-flex items-center" aria-hidden="true"><slot name="icon" /></span>
      <span><slot /></span>
    </span>
  </button>
</template>

<script setup lang="ts">
defineProps<{ accent?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ click: [] }>()
</script>
