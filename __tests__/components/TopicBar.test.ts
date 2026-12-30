import { mount } from '@vue/test-utils'
import { defineComponent, h, ref, computed, onMounted, onUnmounted } from 'vue'
import TopicBar from '~/components/TopicBar.vue'
import { selectFeaturedTopics, type TopicSummary } from '~/utils/topics'

;(globalThis as any).ref = ref
;(globalThis as any).computed = computed
;(globalThis as any).onMounted = onMounted
;(globalThis as any).onUnmounted = onUnmounted

const sampleTopics: TopicSummary[] = [
  { slug: 'ai', label: 'AI', feedCount: 18, flowingCount: 48, freshCount: 12, highInterestCount: 15, avgInterest: 1.6, recentActivity: 9, newestAt: '2026-12-05T16:00:00Z', score: 12.1, featured: true },
  { slug: 'long-reads', label: 'Long reads', feedCount: 10, flowingCount: 22, freshCount: 5, highInterestCount: 8, avgInterest: 1.4, recentActivity: 4, newestAt: '2026-12-05T12:00:00Z', score: 9.8, featured: true },
  { slug: 'tech', label: 'Tech', feedCount: 13, flowingCount: 35, freshCount: 7, highInterestCount: 6, avgInterest: 1.2, recentActivity: 3, newestAt: '2026-12-05T11:00:00Z', score: 8.9, featured: true },
  { slug: 'opinions', label: 'Opinions', feedCount: 10, flowingCount: 19, freshCount: 4, highInterestCount: 5, avgInterest: 1.2, recentActivity: 2, newestAt: '2026-12-05T09:00:00Z', score: 8.2, featured: true },
  { slug: 'europe', label: 'Europe', feedCount: 4, flowingCount: 14, freshCount: 3, highInterestCount: 3, avgInterest: 1.15, recentActivity: 2, newestAt: '2026-12-04T15:00:00Z', score: 7.4, featured: true },
  { slug: 'comics', label: 'Comics', feedCount: 6, flowingCount: 11, freshCount: 2, highInterestCount: 1, avgInterest: 1.0, recentActivity: 1, newestAt: '2026-12-04T10:00:00Z', score: 6.5, featured: true },
  { slug: 'norway', label: 'Norway', feedCount: 3, flowingCount: 3, freshCount: 1, highInterestCount: 1, avgInterest: 1.1, recentActivity: 0, newestAt: '2026-12-03T10:00:00Z', score: 4.1, featured: false },
]

const NuxtLinkStub = defineComponent({
  props: { to: { type: String, required: true } },
  setup(props, { slots, attrs }) {
    return () => h('a', { ...attrs, href: props.to }, slots.default?.())
  },
})

let pinnedRef: ReturnType<typeof ref<string[]>>
let togglePinMock: jest.Mock

beforeEach(() => {
  pinnedRef = ref<string[]>([])
  const topicsRef = ref<TopicSummary[]>(sampleTopics)
  togglePinMock = jest.fn((slug: string) => {
    const key = slug.toLowerCase()
    pinnedRef.value = pinnedRef.value.includes(key)
      ? pinnedRef.value.filter((s) => s !== key)
      : [...pinnedRef.value, key]
  })
  ;(globalThis as any).useTopics = () => ({
    topics: topicsRef,
    pinnedSlugs: pinnedRef,
    ensureTopics: jest.fn().mockResolvedValue(undefined),
    isPinned: (slug: string) => pinnedRef.value.includes(slug.toLowerCase()),
    togglePin: togglePinMock,
    getSelection: (activeSlug?: string | null) =>
      selectFeaturedTopics(topicsRef.value, { pinned: pinnedRef.value, activeSlug }),
  })
})

describe('TopicBar', () => {
  it('renders All plus the 6 featured dynamic topics without unread counts', () => {
    const w = mount(TopicBar, { global: { stubs: { NuxtLink: NuxtLinkStub } } })

    const links = w.findAll('.topic-strip a')
    expect(links.map((l) => l.attributes('href'))).toEqual([
      '/',
      '/ai',
      '/long-reads',
      '/tech',
      '/opinions',
      '/europe',
      '/comics',
    ])
    expect(links[0].classes()).toContain('active')
    expect(links[1].text()).toContain('AI')
    expect(links[1].text()).toBe('AI')
    expect(w.find('.topic-more-btn').text()).toContain('+1')
    w.unmount()
  })

  it('marks the active topic chip and opens the overflow popover with pin controls', async () => {
    const w = mount(TopicBar, {
      props: { activeTag: 'ai' },
      global: { stubs: { NuxtLink: NuxtLinkStub } },
    })

    const aiLink = w.find('.topic-strip a[href="/ai"]')
    expect(aiLink.classes()).toContain('active')

    await w.find('.topic-more-btn').trigger('click')
    expect(w.find('.topic-popover').exists()).toBe(true)
    const rows = w.findAll('.topic-popover-row')
    expect(rows).toHaveLength(7)
    expect(rows[0].find('.topic-popover-link').text()).toBe('AI')

    await rows[6].find('.topic-pin-btn').trigger('click')
    expect(togglePinMock).toHaveBeenCalledWith('norway')
    // Norway is now pinned into the strip!
    expect(w.find('.topic-strip a[href="/norway"]').exists()).toBe(true)
    w.unmount()
  })
})
