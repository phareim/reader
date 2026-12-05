<template>
  <header class="topbar">
    <div class="topbar-left">
      <button class="mobile-menu-btn" type="button" aria-label="Toggle navigation" @click="toggleSidebar">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="4" y1="7" x2="20" y2="7" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="17" x2="20" y2="17" />
        </svg>
      </button>
      <MonoLabel dash class="topbar-title text-ink">Search</MonoLabel>
      <span v-if="results.length" class="topbar-meta">· {{ results.length }} found</span>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <div class="relative">
        <svg
          class="ico pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <line x1="20" y1="20" x2="16.2" y2="16.2" />
        </svg>
        <input
          ref="inputEl"
          v-model="q"
          type="search"
          placeholder="Search everything you subscribe to…"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          class="juice-input pl-10 text-[15px]"
        >
      </div>

      <p v-if="searching" class="mt-8 text-sm text-mute">Searching…</p>
      <p v-else-if="settled && q.trim().length >= 2 && results.length === 0" class="mt-8 text-sm text-mute">
        Nothing matches “{{ q.trim() }}”.
      </p>

      <ul v-else-if="results.length" class="mt-6 space-y-3">
        <li v-for="r in results" :key="r.id" class="juice-card p-5 transition-colors hover:border-rule-strong hover:bg-paper-sunk">
          <NuxtLink :to="`/article/${r.id}`" class="block">
            <div class="flex items-center justify-between gap-4">
              <MonoLabel dash class="text-ink">{{ r.feedTitle }}</MonoLabel>
              <MonoLabel>{{ r.publishedAt ? formatRelativeDate(r.publishedAt) : '' }}</MonoLabel>
            </div>
            <h2 class="mt-2 font-reading text-[19px] font-medium leading-snug tracking-[-0.015em] text-ink">{{ r.title }}</h2>
            <p
              v-if="r.snippet"
              class="mt-1.5 font-reading text-sm font-light leading-relaxed text-mute"
              v-html="renderSnippetHtml(r.snippet)"
            />
          </NuxtLink>
        </li>
      </ul>
    </div>
  </main>
</template>

<script setup lang="ts">
import { renderSnippetHtml } from '~/utils/searchRender'
import { formatRelativeDate } from '~/utils/formatDate'
import { useArticleSearch } from '~/composables/useArticleSearch'

const q = ref('')
const inputEl = ref<HTMLInputElement | null>(null)
const { results, searching, settled } = useArticleSearch(q)
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

onMounted(() => inputEl.value?.focus())
</script>
