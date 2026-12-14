import { mount } from '@vue/test-utils'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import ReaderListenPopover from '~/components/reader/ReaderListenPopover.vue'
import ReadAloudBar from '~/components/reader/ReadAloudBar.vue'
import type { TtsVoiceOption } from '~/composables/useTtsVoices'

// Nuxt auto-imports used inside SFC <script setup>
;(globalThis as any).ref = ref
;(globalThis as any).computed = computed
;(globalThis as any).watch = watch
;(globalThis as any).onMounted = onMounted
;(globalThis as any).onUnmounted = onUnmounted

const sampleVoices: TtsVoiceOption[] = [
  {
    id: 'slopcore:mila',
    handle: 'mila',
    name: 'Mila Strand',
    firstName: 'Mila',
    tagline: 'Bright, warm, slightly husky alto',
    accentColor: '#ff5c93',
    avatarUrl: '/api/tts/avatar/mila',
    kind: 'slopcore',
    engine: 'chatterbox',
  },
  {
    id: 'slopcore:george',
    handle: 'george',
    name: 'George Kane',
    firstName: 'George',
    tagline: 'Smooth, charming male baritone',
    accentColor: '#a78bfa',
    avatarUrl: '/api/tts/avatar/george',
    kind: 'slopcore',
    engine: 'chatterbox',
  },
  {
    id: 'default',
    handle: 'default',
    name: 'Standard',
    firstName: 'Aria',
    tagline: 'Fast default reader',
    accentColor: '#d4f851',
    avatarUrl: null,
    kind: 'default',
    engine: 'magpie',
  },
]

describe('ReaderListenPopover', () => {
  it('lists SlopCore cast + Standard and emits pick on selection', async () => {
    const wrapper = mount(ReaderListenPopover, {
      props: {
        voices: sampleVoices,
        studio3Live: true,
        readAloud: 'idle',
        selectedVoiceId: 'slopcore:mila',
      },
    })

    expect(wrapper.text()).toContain('SlopCore live')
    const rows = wrapper.findAll('.listen-voice-row')
    expect(rows).toHaveLength(3)
    expect(rows[0].text()).toContain('Mila Strand')
    expect(rows[1].text()).toContain('George Kane')
    expect(rows[2].text()).toContain('Standard')

    await rows[1].trigger('click')
    expect(wrapper.emitted('pick')?.[0]).toEqual([sampleVoices[1]])
    wrapper.unmount()
  })

  it('shows a Stop listening footer while active', async () => {
    const wrapper = mount(ReaderListenPopover, {
      props: {
        voices: sampleVoices,
        studio3Live: false,
        readAloud: 'playing',
        activeVoiceId: 'slopcore:mila',
      },
    })

    expect(wrapper.text()).toContain('Cloud studio')
    const stopBtn = wrapper.find('.listen-stop-btn')
    expect(stopBtn.exists()).toBe(true)
    await stopBtn.trigger('click')
    expect(wrapper.emitted('stop')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('ReadAloudBar', () => {
  it('shows processing feedback while preparing and ready badge once audio lands', async () => {
    const wrapper = mount(ReadAloudBar, {
      global: { components: { ReaderListenPopover } },
      props: {
        state: 'preparing',
        activeVoice: sampleVoices[0],
        voices: sampleVoices,
        statusText: "Preparing Mila's voice…",
        engineLabel: 'Cloned',
        index: 0,
        count: 10,
        progress: 0,
        bufferedCount: 0,
        bufferedProgress: 0,
        elapsedSec: 0,
        totalSec: 95,
        rate: 1.0,
      },
    })

    expect(wrapper.find('.listen-bar.is-processing').exists()).toBe(true)
    expect(wrapper.find('.listen-scrubber-shimmer').exists()).toBe(true)
    expect(wrapper.text()).toContain('Processing')
    expect(wrapper.text()).toContain("Preparing Mila's voice…")

    await wrapper.setProps({
      state: 'playing',
      justReady: true,
      statusText: 'First sentence of the article.',
      bufferedCount: 3,
      bufferedProgress: 30,
      progress: 8,
      elapsedSec: 7,
    })

    expect(wrapper.find('.listen-badge--ready').text()).toBe('Ready')
    expect(wrapper.text()).toContain('First sentence of the article.')
    expect(wrapper.text()).toContain('3 ready')
    expect(wrapper.text()).toContain('0:07/1:35')
    wrapper.unmount()
  })

  it('shows the Follow pill when user scrolls away, switches narrator, and cycles speed', async () => {
    const wrapper = mount(ReadAloudBar, {
      global: { components: { ReaderListenPopover } },
      props: {
        state: 'playing',
        activeVoice: sampleVoices[0],
        voices: sampleVoices,
        studio3Live: true,
        index: 2,
        count: 8,
        progress: 35,
        rate: 1.25,
        autoFollow: true,
        followPausedByUser: true,
      },
    })

    const follow = wrapper.find('.listen-follow-pill')
    expect(follow.exists()).toBe(true)
    await follow.trigger('click')
    expect(wrapper.emitted('resumeFollow')).toHaveLength(1)

    await wrapper.find('.listen-speed').trigger('click')
    expect(wrapper.emitted('cycleRate')).toHaveLength(1)

    // Clicking the narrator portrait opens the inline upward voice switcher
    await wrapper.find('.listen-narrator-btn').trigger('click')
    expect(wrapper.find('.listen-popover--up').exists()).toBe(true)
    await wrapper.findAll('.listen-voice-row')[1].trigger('click')
    expect(wrapper.emitted('pickVoice')?.[0]).toEqual([sampleVoices[1]])
    wrapper.unmount()
  })
})
