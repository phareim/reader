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
      <MonoLabel dash class="topbar-title text-ink">Taste</MonoLabel>
      <span v-if="data?.trainedAt" class="topbar-meta">· trained {{ formatRelativeDate(data.trainedAt) }}</span>
    </div>

    <div class="topbar-actions">
      <ActionLabel accent :disabled="retraining" @click="retrain">
        {{ retraining ? 'Training…' : 'Retrain now' }}
      </ActionLabel>
    </div>
  </header>

  <main class="room-scroll">
    <div class="room-shell">
      <div v-if="loading" class="py-12 text-center">
        <MonoLabel dash>Loading taste model…</MonoLabel>
      </div>

      <template v-else-if="data">
        <!-- Untrained callout -->
        <section v-if="!data.trained" class="juice-card p-6 text-center">
          <MonoLabel dash>Personal ranking engine</MonoLabel>
          <p class="mx-auto mt-3 max-w-md font-reading text-base font-light leading-relaxed text-mute">
            Train a transparent taste scorer directly from your stars, highlights, saves, deep reads, skips, and SFL saves.
            No black box — every weight and reason stays visible right here.
          </p>
          <div class="mt-5">
            <ActionLabel accent :disabled="retraining" @click="retrain">
              {{ retraining ? 'Training…' : 'Train taste model' }}
            </ActionLabel>
          </div>
        </section>

        <template v-else>
          <!-- Signal overview + morning selectivity -->
          <section class="juice-card p-5">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div>
                <MonoLabel dash>Learned from your signals</MonoLabel>
                <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-mute tabular-nums">
                  <span><strong class="text-ink">{{ data.stats.stars }}</strong> stars</span>
                  <span><strong class="text-ink">{{ data.stats.highlights }}</strong> highlights</span>
                  <span><strong class="text-ink">{{ data.stats.saves }}</strong> saves</span>
                  <span><strong class="text-ink">{{ data.stats.elevates }}</strong> SFL elevates</span>
                  <span><strong class="text-ink">{{ data.stats.deepReads }}</strong> deep reads</span>
                  <span v-if="data.stats.sflSaves > 0"><strong class="text-accent-ink">{{ data.stats.sflSaves }}</strong> SFL saves</span>
                  <span><strong class="text-ink">{{ data.stats.explicitSkips + data.stats.triageSkips }}</strong> skips</span>
                  <span><strong class="text-ink">{{ data.foldedDuplicates }}</strong> cross-source duplicates folded</span>
                </div>
              </div>

              <div class="w-full sm:w-auto">
                <div class="popover-label mb-1.5">Morning feed selectivity</div>
                <div class="seg-control" role="group" aria-label="Morning feed selectivity">
                  <button
                    v-for="preset in TASTE_DEFAULTS.PRESETS"
                    :key="preset.id"
                    type="button"
                    class="seg-btn taste-preset-btn"
                    :class="{ active: Math.round(data.morningThreshold) === preset.threshold }"
                    :disabled="savingOverrides"
                    @click="setThreshold(preset.threshold)"
                  >{{ preset.label }} ({{ preset.threshold }}+)</button>
                </div>
              </div>
            </div>
          </section>

          <!-- Live morning preview -->
          <section v-if="data.preview.length" class="mt-8">
            <div class="mb-3 flex items-center justify-between px-1">
              <MonoLabel dash>Top morning picks right now</MonoLabel>
              <NuxtLink to="/" class="text-xs text-mute transition-colors hover:text-ink">Open Deck →</NuxtLink>
            </div>
            <ul class="juice-card divide-y divide-rule">
              <li v-for="item in data.preview" :key="item.id" class="px-5 py-3.5">
                <NuxtLink :to="`/article/${item.id}`" class="group block">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                      <p class="font-reading text-[15px] font-medium leading-snug text-ink transition-colors group-hover:text-accent-ink">
                        {{ item.title }}
                      </p>
                      <div class="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <MonoLabel>{{ item.feedTitle }}</MonoLabel>
                        <span
                          v-for="r in item.tasteReasons.slice(0, 2)"
                          :key="r.code + r.label"
                          class="taste-pill taste-pill--compact"
                          :class="{ 'taste-pill--strong': r.impact >= 0.35 }"
                          :title="r.detail || r.label"
                        >{{ r.label }}</span>
                      </div>
                    </div>
                    <span class="taste-score-badge shrink-0 tabular-nums">{{ Math.round(item.tasteScore) }}</span>
                  </div>
                </NuxtLink>
              </li>
            </ul>
          </section>

          <!-- Manual keyword tuning -->
          <section class="mt-8">
            <div class="mb-3 px-1">
              <MonoLabel dash>Manual topic rules</MonoLabel>
            </div>
            <div class="juice-card p-5">
              <form class="flex flex-wrap items-center gap-2.5" @submit.prevent="addKeywordRule('boost')">
                <input
                  v-model="keywordInput"
                  type="text"
                  placeholder="Add keyword or phrase (e.g. agentic, rust, deals)…"
                  class="juice-input flex-1 min-w-[200px]"
                >
                <button type="button" class="btn-primary py-2 text-xs" :disabled="savingOverrides || !keywordInput.trim()" @click="addKeywordRule('boost')">
                  + Boost
                </button>
                <button type="button" class="btn-subtle py-2 text-xs" :disabled="savingOverrides || !keywordInput.trim()" @click="addKeywordRule('mute')">
                  − Mute
                </button>
              </form>

              <div v-if="data.overrides.boostKeywords.length || data.overrides.muteKeywords.length" class="mt-4 flex flex-wrap gap-2">
                <button
                  v-for="kw in data.overrides.boostKeywords"
                  :key="'b-' + kw"
                  type="button"
                  class="taste-pill taste-pill--strong"
                  title="Click to remove boost"
                  @click="removeKeywordRule('boost', kw)"
                >
                  <span class="taste-pill-dot" />
                  <span>+ {{ kw }} ×</span>
                </button>
                <button
                  v-for="kw in data.overrides.muteKeywords"
                  :key="'m-' + kw"
                  type="button"
                  class="taste-pill taste-pill--muted"
                  title="Click to remove mute"
                  @click="removeKeywordRule('mute', kw)"
                >
                  <span>− {{ kw }} ×</span>
                </button>
              </div>
            </div>
          </section>

          <!-- Feed affinity -->
          <section v-if="data.topFeeds.length || data.lowFeeds.length" class="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            <div>
              <div class="mb-3 px-1">
                <MonoLabel dash>Feeds that lift</MonoLabel>
              </div>
              <ul class="juice-card divide-y divide-rule">
                <li v-for="f in data.topFeeds" :key="f.feedId" class="flex items-center justify-between gap-3 px-4 py-3">
                  <div class="min-w-0">
                    <div class="truncate text-sm font-medium text-ink">{{ f.title }}</div>
                    <div class="text-xs text-mute tabular-nums">
                      {{ f.engaged }}/{{ f.seen }} engaged ({{ Math.round(f.engageRate * 100) }}%) · +{{ f.weight.toFixed(2) }}
                    </div>
                  </div>
                  <button
                    type="button"
                    class="btn-subtle px-2.5 py-1 text-xs shrink-0"
                    :class="{ active: isFeedBoosted(f.feedId) }"
                    :disabled="savingOverrides"
                    @click="toggleFeedRule(f.feedId, 'boost')"
                  >{{ isFeedBoosted(f.feedId) ? 'Boosted' : 'Boost' }}</button>
                </li>
              </ul>
            </div>

            <div>
              <div class="mb-3 px-1">
                <MonoLabel dash>Feeds you skip most</MonoLabel>
              </div>
              <ul class="juice-card divide-y divide-rule">
                <li v-for="f in data.lowFeeds" :key="f.feedId" class="flex items-center justify-between gap-3 px-4 py-3">
                  <div class="min-w-0">
                    <div class="truncate text-sm font-medium text-ink">{{ f.title }}</div>
                    <div class="text-xs text-mute tabular-nums">
                      {{ f.engaged }}/{{ f.seen }} engaged · {{ f.weight.toFixed(2) }}
                    </div>
                  </div>
                  <button
                    type="button"
                    class="btn-subtle px-2.5 py-1 text-xs shrink-0"
                    :class="{ active: isFeedMuted(f.feedId) }"
                    :disabled="savingOverrides"
                    @click="toggleFeedRule(f.feedId, 'mute')"
                  >{{ isFeedMuted(f.feedId) ? 'Muted' : 'Mute' }}</button>
                </li>
              </ul>
            </div>
          </section>

          <!-- Learned keywords & SFL themes -->
          <section v-if="data.positiveKeywords.length || data.negativeKeywords.length" class="mt-8">
            <div class="mb-3 px-1">
              <MonoLabel dash>Learned topics &amp; SFL themes</MonoLabel>
            </div>
            <div class="juice-card p-5 space-y-4">
              <div v-if="data.positiveKeywords.length">
                <div class="popover-label mb-2">Topics that lift articles</div>
                <div class="flex flex-wrap gap-1.5">
                  <span
                    v-for="k in data.positiveKeywords"
                    :key="k.term"
                    class="taste-pill"
                    :class="{ 'taste-pill--strong': k.source === 'sfl' || k.source === 'both' }"
                    :title="`Weight +${k.weight.toFixed(2)} · source: ${k.source}`"
                  >
                    <span v-if="k.source === 'sfl' || k.source === 'both'" class="taste-pill-dot" aria-hidden="true" />
                    <span>{{ k.term }}</span>
                    <span class="opacity-60">+{{ k.weight.toFixed(1) }}</span>
                  </span>
                </div>
              </div>

              <div v-if="data.negativeKeywords.length">
                <div class="popover-label mb-2">Topics you usually skip</div>
                <div class="flex flex-wrap gap-1.5">
                  <span
                    v-for="k in data.negativeKeywords"
                    :key="k.term"
                    class="taste-pill taste-pill--muted"
                    :title="`Weight ${k.weight.toFixed(2)}`"
                  >
                    <span>{{ k.term }}</span>
                    <span class="opacity-60">{{ k.weight.toFixed(1) }}</span>
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- Authors & SFL Domains -->
          <section v-if="data.topAuthors.length || data.topDomains.length" class="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            <div v-if="data.topDomains.length">
              <div class="mb-3 px-1">
                <MonoLabel dash>Domains from SFL &amp; Reader</MonoLabel>
              </div>
              <div class="juice-card p-4 flex flex-wrap gap-1.5">
                <span
                  v-for="d in data.topDomains"
                  :key="d.host"
                  class="taste-pill"
                  :class="{ 'taste-pill--strong': d.sflCount > 0 }"
                  :title="`${d.sflCount} in SFL · ${d.readerCount} in Reader · +${d.weight.toFixed(2)}`"
                >
                  <span v-if="d.sflCount > 0" class="taste-pill-dot" aria-hidden="true" />
                  <span>{{ d.host }}</span>
                </span>
              </div>
            </div>

            <div v-if="data.topAuthors.length">
              <div class="mb-3 px-1">
                <MonoLabel dash>Writers you read deeply</MonoLabel>
              </div>
              <div class="juice-card p-4 flex flex-wrap gap-1.5">
                <span
                  v-for="a in data.topAuthors"
                  :key="a.key"
                  class="taste-pill"
                  :title="`${a.engaged}/${a.seen} engaged · +${a.weight.toFixed(2)}`"
                >
                  <span>{{ a.label }}</span>
                </span>
              </div>
            </div>
          </section>
        </template>
      </template>
    </div>
  </main>
</template>

<script setup lang="ts">
import { formatRelativeDate } from '~/utils/formatDate'
import { TASTE_DEFAULTS, type TasteOverrides } from '~/utils/tasteModel'

const sidebar = typeof useSidebar === 'function' ? useSidebar() : null
function toggleSidebar() {
  sidebar?.toggleSidebar()
}
const { showSuccess, showError } = useToast()

const data = ref<any>(null)
const loading = ref(true)
const retraining = ref(false)
const savingOverrides = ref(false)
const keywordInput = ref('')

async function loadTaste() {
  loading.value = true
  try {
    data.value = await $fetch('/api/taste')
  } catch {
    showError('Could not load taste model')
  } finally {
    loading.value = false
  }
}

async function retrain() {
  if (retraining.value) return
  retraining.value = true
  try {
    const res = await $fetch<{ scoredCount: number; duplicatesFolded: number }>('/api/taste/retrain', {
      method: 'POST',
    })
    await loadTaste()
    const dupText = res.duplicatesFolded > 0 ? `, folded ${res.duplicatesFolded} duplicates` : ''
    showSuccess(`Trained — scored ${res.scoredCount} unread${dupText}`)
  } catch {
    showError('Retrain failed')
  } finally {
    retraining.value = false
  }
}

async function patchOverrides(patch: { morningThreshold?: number; overrides?: Partial<TasteOverrides> }) {
  if (savingOverrides.value) return
  savingOverrides.value = true
  try {
    await $fetch('/api/taste/overrides', { method: 'PATCH', body: patch })
    await loadTaste()
    showSuccess('Taste rules updated')
  } catch {
    showError('Could not save taste rules')
  } finally {
    savingOverrides.value = false
  }
}

function setThreshold(threshold: number) {
  patchOverrides({ morningThreshold: threshold })
}

function isFeedBoosted(feedId: number): boolean {
  return Boolean(data.value?.overrides?.boostFeeds?.includes(feedId))
}

function isFeedMuted(feedId: number): boolean {
  return Boolean(data.value?.overrides?.muteFeeds?.includes(feedId))
}

function toggleFeedRule(feedId: number, mode: 'boost' | 'mute') {
  const cur: TasteOverrides = data.value?.overrides || {
    boostFeeds: [],
    muteFeeds: [],
    boostKeywords: [],
    muteKeywords: [],
  }
  const boost = cur.boostFeeds.filter((id) => id !== feedId)
  const mute = cur.muteFeeds.filter((id) => id !== feedId)
  if (mode === 'boost' && !cur.boostFeeds.includes(feedId)) boost.push(feedId)
  if (mode === 'mute' && !cur.muteFeeds.includes(feedId)) mute.push(feedId)
  patchOverrides({ overrides: { ...cur, boostFeeds: boost, muteFeeds: mute } })
}

function addKeywordRule(mode: 'boost' | 'mute') {
  const kw = keywordInput.value.trim().toLowerCase()
  if (kw.length < 2) return
  const cur: TasteOverrides = data.value?.overrides || {
    boostFeeds: [],
    muteFeeds: [],
    boostKeywords: [],
    muteKeywords: [],
  }
  const boost = cur.boostKeywords.filter((k) => k !== kw)
  const mute = cur.muteKeywords.filter((k) => k !== kw)
  if (mode === 'boost') boost.push(kw)
  else mute.push(kw)
  keywordInput.value = ''
  patchOverrides({ overrides: { ...cur, boostKeywords: boost, muteKeywords: mute } })
}

function removeKeywordRule(mode: 'boost' | 'mute', kw: string) {
  const cur: TasteOverrides = data.value?.overrides || {
    boostFeeds: [],
    muteFeeds: [],
    boostKeywords: [],
    muteKeywords: [],
  }
  const next: TasteOverrides = {
    ...cur,
    boostKeywords: mode === 'boost' ? cur.boostKeywords.filter((k) => k !== kw) : cur.boostKeywords,
    muteKeywords: mode === 'mute' ? cur.muteKeywords.filter((k) => k !== kw) : cur.muteKeywords,
  }
  patchOverrides({ overrides: next })
}

onMounted(() => {
  loadTaste()
})
</script>
