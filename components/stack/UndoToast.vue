<template>
  <Transition name="undo">
    <div
      v-if="visible"
      class="undo-wrap fixed left-1/2 z-50 -translate-x-1/2"
    >
      <ActionLabel accent class="shadow-xl" @click="emit('undo')">Undo {{ label }}</ActionLabel>
    </div>
  </Transition>
</template>

<script setup lang="ts">
defineProps<{ visible: boolean; label: string }>()
const emit = defineEmits<{ undo: [] }>()
</script>

<style scoped>
.undo-wrap {
  bottom: calc(4.5rem + env(safe-area-inset-bottom));
}
@media (min-width: 961px) {
  .undo-wrap {
    left: calc(50% + 116px);
    bottom: 24px;
  }
}
.undo-enter-active, .undo-leave-active { transition: opacity .2s ease, transform .2s ease; }
.undo-enter-from, .undo-leave-to { opacity: 0; transform: translate(-50%, 6px); }
</style>
