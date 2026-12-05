<script setup lang="ts">
import { useRegisterSW } from 'virtual:pwa-register/vue'

const {
  needRefresh,
  updateServiceWorker,
} = useRegisterSW()

const close = () => {
  needRefresh.value = false
}

const update = async () => {
  await updateServiceWorker()
}
</script>

<template>
  <Transition name="slide-up">
    <div
      v-if="needRefresh"
      class="fixed bottom-4 left-4 right-4 z-50 md:left-auto md:right-5 md:max-w-sm"
    >
      <div class="pwa-card p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1">
            <MonoLabel dash accent>Update available</MonoLabel>
            <p class="mt-1.5 text-sm leading-relaxed text-ink">
              A new version of The Reader is ready.
            </p>
          </div>
          <button
            type="button"
            class="action-btn icon-only"
            aria-label="Close"
            @click="close"
          >
            <svg class="ico" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="mt-3.5 flex items-center gap-2.5">
          <ActionLabel accent @click="update">Reload</ActionLabel>
          <ActionLabel @click="close">Later</ActionLabel>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.pwa-card {
  background: var(--bg-pill);
  border: 1px solid var(--rule-segment);
  border-radius: 14px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
}
.slide-up-enter-active,
.slide-up-leave-active {
  transition: all 0.25s ease;
}
.slide-up-enter-from,
.slide-up-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
