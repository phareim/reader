<template>
  <section v-if="echoes.length" class="reader-echoes" aria-label="From your archive">
    <div class="reader-echoes__head">
      <span class="reader-echoes__eyebrow">
        <span class="reader-echoes__dot" aria-hidden="true" />
        <span>Previously in your archive</span>
      </span>
      <a
        href="https://ekko.phareim.no"
        target="_blank"
        rel="noopener noreferrer"
        class="reader-echoes__more"
      >ekko &rarr;</a>
    </div>

    <ul class="reader-echoes__list">
      <li v-for="item in echoes" :key="item.key" class="reader-echoes__card">
        <div class="reader-echoes__top">
          <span class="reader-echoes__meta">{{ item.sourceLabel }} · {{ item.kindLabel }} · {{ item.age }}</span>
          <div class="reader-echoes__actions">
            <button type="button" class="reader-echoes__act" @click="rest(item)">Rest</button>
            <button type="button" class="reader-echoes__act" aria-label="Dismiss here" @click="dismiss(item)">&times;</button>
          </div>
        </div>

        <NuxtLink
          v-if="item.source === 'reader' && item.meta?.articleId"
          :to="`/article/${item.meta.articleId}`"
          class="reader-echoes__title"
          @click="trackOpen(item.key)"
        >{{ item.title }}</NuxtLink>
        <a
          v-else-if="item.url"
          :href="item.url"
          target="_blank"
          rel="noopener noreferrer"
          class="reader-echoes__title"
          @click="trackOpen(item.key)"
        >{{ item.title }}</a>
        <span v-else class="reader-echoes__title reader-echoes__title--plain">{{ item.title }}</span>

        <p v-if="showExcerpt(item)" class="reader-echoes__excerpt">{{ item.excerpt }}</p>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

interface EkkoItem {
  key: string
  source: string
  sourceLabel: string
  kind: string
  kindLabel: string
  title: string
  excerpt: string
  url: string | null
  age: string
  meta?: { articleId?: number }
}

const props = defineProps<{
  articleId: number
  title: string
  url?: string | null
  text: string
  personal: boolean
}>()

const echoes = ref<EkkoItem[]>([])
let seq = 0

function showExcerpt(item: EkkoItem): boolean {
  if (!item.excerpt) return false
  return item.excerpt.toLowerCase().slice(0, 40) !== item.title.toLowerCase().slice(0, 40)
}

async function load() {
  echoes.value = []
  if (!props.personal || !props.title) return
  const plain = props.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  if ((props.title.length + plain.length) < 30) return
  const mine = ++seq
  try {
    const res = await $fetch<{ echoes: EkkoItem[] }>('/api/ekko/echoes', {
      method: 'POST',
      body: {
        articleId: props.articleId,
        title: props.title,
        url: props.url || null,
        text: plain.slice(0, 3200),
      },
    })
    if (mine === seq) echoes.value = res?.echoes ?? []
  } catch {
    // Fail silent: reading stays completely calm.
  }
}

watch(() => [props.articleId, props.personal] as const, () => { void load() }, { immediate: true })

function trackOpen(itemKey: string) {
  void $fetch('/api/ekko/feedback', { method: 'POST', body: { action: 'open', itemKey } }).catch(() => {})
}

function dismiss(item: EkkoItem) {
  echoes.value = echoes.value.filter((e) => e.key !== item.key)
  void $fetch('/api/ekko/feedback', {
    method: 'POST',
    body: { action: 'dismiss', itemKey: item.key, contextKey: `reader:a:${props.articleId}` },
  }).catch(() => {})
}

function rest(item: EkkoItem) {
  echoes.value = echoes.value.filter((e) => e.key !== item.key)
  void $fetch('/api/ekko/feedback', {
    method: 'POST',
    body: { action: 'rest', itemKey: item.key, days: 90 },
  }).catch(() => {})
}
</script>

<style scoped>
.reader-echoes {
  margin-top: 48px;
  padding-top: 28px;
  border-top: 1px solid var(--rule-main);
}

.reader-echoes__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.reader-echoes__eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-ui);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--ink-secondary);
}

.reader-echoes__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--accent, #d4f851);
  opacity: 0.75;
}

.reader-echoes__more {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
  text-decoration: none;
  transition: color 150ms ease;
}
.reader-echoes__more:hover { color: var(--ink-primary); }

.reader-echoes__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.reader-echoes__card {
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--bg-surface);
  border: 1px solid var(--rule-main);
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: border-color 160ms ease;
}
.reader-echoes__card:hover {
  border-color: var(--rule-strong, #333036);
}

.reader-echoes__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.reader-echoes__meta {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-byline);
}

.reader-echoes__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  opacity: 0.45;
  transition: opacity 150ms ease;
}
.reader-echoes__card:hover .reader-echoes__actions,
.reader-echoes__card:focus-within .reader-echoes__actions {
  opacity: 1;
}

.reader-echoes__act {
  background: none;
  border: 0;
  padding: 2px 4px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--ink-secondary);
  cursor: pointer;
}
.reader-echoes__act:hover { color: var(--ink-primary); }

.reader-echoes__title {
  font-family: var(--font-reading);
  font-size: 16px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ink-primary);
  text-decoration: none;
  text-wrap: balance;
}
a.reader-echoes__title:hover {
  color: var(--accent, #d4f851);
}

.reader-echoes__excerpt {
  margin: 2px 0 0;
  font-family: var(--font-reading);
  font-size: 14px;
  font-weight: 300;
  line-height: 1.55;
  color: var(--ink-secondary);
  text-wrap: pretty;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
