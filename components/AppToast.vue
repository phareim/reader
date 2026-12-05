<template>
  <div class="sr-only" role="status" aria-live="polite">{{ success || '' }}</div>
  <div class="sr-only" role="alert" aria-live="assertive">{{ error || '' }}</div>

  <Transition name="toast">
    <div
      v-if="success || error"
      aria-hidden="true"
      class="toast-pill fixed left-1/2 z-50 -translate-x-1/2"
      :class="error ? 'toast-pill--error' : ''"
    >
      <span class="lime-dot" :style="error ? { background: 'var(--danger)' } : undefined" />
      <span>{{ success || error }}</span>
    </div>
  </Transition>
</template>

<script setup lang="ts">
const { success, error } = useToast()
</script>

<style scoped>
.toast-pill {
  bottom: calc(4.5rem + env(safe-area-inset-bottom));
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 15px;
  border-radius: 10px;
  background: var(--bg-pill);
  border: 1px solid var(--rule-segment);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  white-space: nowrap;
}
.toast-pill--error {
  border-color: rgba(240, 117, 117, 0.45);
}
@media (min-width: 961px) {
  .toast-pill {
    left: calc(50% + 116px);
    bottom: 24px;
  }
}
.toast-enter-active, .toast-leave-active { transition: opacity .2s ease, transform .2s ease; }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translate(-50%, 6px); }
</style>
