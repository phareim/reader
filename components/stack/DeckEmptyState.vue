<template>
  <div class="juice-card flex h-full w-full flex-col items-center justify-center gap-5 px-8 py-12 text-center">
    <span class="caught-badge" aria-hidden="true">
      <span class="lime-dot" />
      <span>{{ noFeeds ? 'No sources' : 'Caught up' }}</span>
    </span>
    <template v-if="noFeeds">
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        Nothing here yet. Add your first feed and the deck fills itself.
      </p>
      <ActionLabel accent @click="navigateTo('/sources')">Add a source</ActionLabel>
    </template>
    <template v-else-if="filteredOutCount && filteredOutCount > 0">
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        Caught up on today’s picks. {{ filteredOutCount }} lower-priority
        {{ filteredOutCount === 1 ? 'item is' : 'items are' }} waiting in All.
      </p>
      <div class="flex flex-wrap items-center justify-center gap-2.5">
        <ActionLabel @click="emit('showAll')">Show all ({{ filteredOutCount }})</ActionLabel>
        <NuxtLink to="/taste" class="btn-subtle text-xs">Tune taste</NuxtLink>
      </div>
    </template>
    <template v-else>
      <p class="max-w-xs font-reading text-base font-light leading-relaxed text-mute">
        All caught up. The next good thing will arrive on its own time.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
defineProps<{ noFeeds?: boolean; filteredOutCount?: number }>()
const emit = defineEmits<{ showAll: [] }>()
</script>

<style scoped>
.caught-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  background: var(--bg-pill);
  border: 1px solid var(--rule-segment);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-primary);
}
</style>
