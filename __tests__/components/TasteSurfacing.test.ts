import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import ArticleCard from '~/components/stack/ArticleCard.vue'
import MiniCard from '~/components/grid/MiniCard.vue'
import DeckEmptyState from '~/components/stack/DeckEmptyState.vue'
import YouTubePlayer from '~/components/reader/YouTubePlayer.vue'

const stubs = {
  CardFrame: defineComponent({ setup: (_, { slots }) => () => h('div', slots.default?.()) }),
  MonoLabel: defineComponent({ setup: (_, { slots }) => () => h('span', slots.default?.()) }),
  HairlineRule: true,
  FeedFavicon: true,
  ActionLabel: defineComponent({
    emits: ['click'],
    setup: (_, { slots, emit }) => () => h('button', { onClick: () => emit('click') }, slots.default?.()),
  }),
  NuxtLink: defineComponent({
    props: ['to'],
    setup: (p: any, { slots }) => () => h('a', { href: p.to }, slots.default?.()),
  }),
}

describe('surfacing UI components', () => {
  it('ArticleCard renders "why this surfaced" pills and YouTube badge', () => {
    const w = mount(ArticleCard, {
      props: {
        article: {
          id: 1,
          feedId: 10,
          feedTitle: 'Karpathy',
          guid: 'yt:1',
          title: 'Deep Dive into LLMs',
          url: 'https://www.youtube.com/watch?v=2TFjTjwoOdc',
          imageUrl: 'https://i.ytimg.com/vi/2TFjTjwoOdc/hqdefault.jpg',
          summary: 'A technical walkthrough.',
          publishedAt: '2026-12-08T08:00:00Z',
          isRead: false,
          isStarred: false,
          tasteScore: 86,
          tasteReasons: [
            { code: 'sfl_domain', label: 'Saved in SFL', detail: 'You save karpathy.ai in SFL', impact: 0.7 },
            { code: 'cross_source', label: 'Also in Daring Fireball', detail: 'Also via Daring Fireball', impact: 0.55 },
          ],
        },
      },
      global: { stubs },
    })

    expect(w.text()).toContain('Saved in SFL')
    expect(w.text()).toContain('Also in Daring Fireball')
    expect(w.find('.yt-card-badge').exists()).toBe(true)
  })

  it('MiniCard displays the primary surfacing reason pill', () => {
    const w = mount(MiniCard, {
      props: {
        article: {
          id: 2,
          feedId: 20,
          feedTitle: 'NOEMA',
          guid: 'g2',
          title: 'AI and Democracy',
          url: 'https://noemamag.com/ai-democracy',
          publishedAt: '2026-12-08T08:00:00Z',
          isRead: false,
          isStarred: false,
          tasteScore: 81,
          tasteReasons: [{ code: 'feed_favorite', label: 'Favorite feed', impact: 0.65 }],
        },
      },
      global: { stubs },
    })
    expect(w.text()).toContain('Favorite feed')
  })

  it('YouTubePlayer stays privacy-clean until clicked, then mounts youtube-nocookie embed', async () => {
    const w = mount(YouTubePlayer, {
      props: {
        videoId: '2TFjTjwoOdc',
        title: 'LLM Talk',
        watchUrl: 'https://www.youtube.com/watch?v=2TFjTjwoOdc',
      },
    })

    expect(w.find('iframe').exists()).toBe(false)
    await w.find('button.yt-player-poster').trigger('click')
    const iframe = w.find('iframe')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('src')).toContain('https://www.youtube-nocookie.com/embed/2TFjTjwoOdc')
  })

  it('DeckEmptyState offers "Show all" when morning filter hid lower-priority items', async () => {
    const w = mount(DeckEmptyState, {
      props: { filteredOutCount: 14 },
      global: { stubs },
    })
    expect(w.text()).not.toContain('14')
    expect(w.text()).toContain('Show all')
    await w.find('button').trigger('click')
    expect(w.emitted('showAll')).toBeTruthy()
  })
})
