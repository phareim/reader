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
      <MonoLabel dash class="topbar-title text-ink">Good reads</MonoLabel>
      <span class="topbar-meta">· {{ articles.length }} starred</span>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <p v-if="loading" class="py-10 text-sm text-mute">Loading…</p>
      <div v-else-if="articles.length === 0" class="juice-card px-6 py-12 text-center">
        <p class="font-reading text-base font-light text-mute">
          Nothing starred yet — mark a good read at the end of an article.
        </p>
      </div>

      <ul v-else class="space-y-3">
        <li v-for="a in articles" :key="a.id" class="juice-card p-5 transition-colors hover:border-rule-strong">
          <NuxtLink :to="`/article/${a.id}`" class="block">
            <div class="flex items-center justify-between gap-4">
              <MonoLabel dash class="text-ink">{{ a.feedTitle }}</MonoLabel>
              <MonoLabel>{{ a.goodReadAt ? formatRelativeDate(a.goodReadAt) : '' }}</MonoLabel>
            </div>
            <h2 class="mt-2 font-reading text-[19px] font-medium leading-snug tracking-[-0.015em] text-ink">{{ a.title }}</h2>
            <p v-if="excerpt(a.summary, 150)" class="mt-1.5 font-reading text-sm font-light leading-relaxed text-mute">
              {{ excerpt(a.summary, 150) }}
            </p>
          </NuxtLink>
          <div class="mt-3.5 flex justify-end border-t border-rule pt-3">
            <button
              type="button"
              class="gr-remove mono-button mono-button--danger"
              @click="remove(a.id)"
            >Remove</button>
          </div>
        </li>
      </ul>
    </div>
  </main>
</template>

<script setup lang="ts">
import { excerpt } from '~/utils/cardData'
import { formatRelativeDate } from '~/utils/formatDate'

interface GoodReadRow {
  id: number
  feedId: number
  feedTitle: string
  title: string
  url: string | null
  summary: string | null
  goodReadAt: string | null
}

const { unmarkGoodRead } = useGoodReads()
const { showError, showSuccess } = useToast()
const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}

const articles = ref<GoodReadRow[]>([])
const loading = ref(true)

async function load() {
  loading.value = true
  try {
    const res = await $fetch<{ articles: GoodReadRow[] }>('/api/good-reads')
    articles.value = res.articles
  } catch {
    showError('Could not load good reads')
  } finally {
    loading.value = false
  }
}

async function remove(id: number) {
  try {
    await unmarkGoodRead(id)
    articles.value = articles.value.filter((a) => a.id !== id)
    showSuccess('Good-read mark removed')
  } catch {
    showError('Could not remove')
  }
}

onMounted(() => load())
</script>
