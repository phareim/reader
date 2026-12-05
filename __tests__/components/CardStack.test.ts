import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import CardStack from '~/components/stack/CardStack.vue'
// Same file jest maps 'motion-v' to (moduleNameMapper), so this shares the
// module instance the component sees — imported by path for correct typing.
import { __setManualAnimations, __resolveAnimations } from '~/__tests__/mocks/motion-v'

const saveArticle = jest.fn().mockResolvedValue(undefined)
const unsaveArticle = jest.fn().mockResolvedValue(undefined)
const markAsRead = jest.fn().mockResolvedValue(undefined)
const markReadLocally = jest.fn()
const prefetchArticle = jest.fn().mockResolvedValue(undefined)
const warmArticle = jest.fn()
const elevate = jest.fn().mockResolvedValue({ ideaId: 'idea-1', existing: false })
const unElevate = jest.fn().mockResolvedValue(undefined)
const showError = jest.fn()

// Nuxt auto-imported composables don't exist under Jest — provide globals.
;(globalThis as any).useSavedArticles = () => ({ saveArticle, unsaveArticle })
;(globalThis as any).useArticles = () => ({ markAsRead, markReadLocally, prefetchArticle, warmArticle })
;(globalThis as any).useElevate = () => ({ elevate, unElevate })
;(globalThis as any).useToast = () => ({ showError })
;(globalThis as any).useHaptics = () => ({ tick: jest.fn() })
;(globalThis as any).navigateTo = jest.fn()

const stubs = {
  ArticleCard: defineComponent({ props: ['article'], setup: (p: any) => () => h('div', `card-${p.article.id}`) }),
  DeckEmptyState: true,
  UndoToast: true,
  ActionLabel: true,
  MonoLabel: true,
}

const articles = [
  { id: 1, title: 'One', feedTitle: 'Feed', isRead: false },
  { id: 2, title: 'Two', feedTitle: 'Feed', isRead: false },
  { id: 3, title: 'Three', feedTitle: 'Feed', isRead: false },
] as any[]

function mountStack(props: Record<string, unknown> = {}) {
  return mount(CardStack, { props: { articles, ...props }, global: { stubs } })
}

beforeEach(() => {
  jest.clearAllMocks()
  __setManualAnimations(false)
})

describe('CardStack reader warm-up', () => {
  afterEach(() => jest.useRealTimers())

  it('warms the top card once it has settled, not cards flicked past', async () => {
    jest.useFakeTimers()
    const w = mountStack()
    jest.advanceTimersByTime(100)
    expect(warmArticle).not.toHaveBeenCalled()
    await (w.vm as any).commit('down')
    await flushPromises()
    jest.advanceTimersByTime(800)
    expect(warmArticle).toHaveBeenCalledTimes(1)
    expect(warmArticle).toHaveBeenCalledWith(2)
  })
})

describe('CardStack commit wiring', () => {
  it('left commit marks the top card read and advances', async () => {
    const w = mountStack()
    await (w.vm as any).commit('left')
    await flushPromises()
    expect(markAsRead).toHaveBeenCalledWith(1, true)
    expect(w.text()).toContain('card-2')
  })

  it('right commit saves to the shelf', async () => {
    const w = mountStack()
    await (w.vm as any).commit('right')
    await flushPromises()
    expect(saveArticle).toHaveBeenCalledWith(1)
  })

  it('down commit skips with no API call', async () => {
    const w = mountStack()
    await (w.vm as any).commit('down')
    await flushPromises()
    expect(saveArticle).not.toHaveBeenCalled()
    expect(markAsRead).not.toHaveBeenCalled()
    expect(w.text()).toContain('card-2')
  })

  it('up commit elevates and marks read locally without a redundant PATCH', async () => {
    const w = mountStack()
    await (w.vm as any).commit('up')
    await flushPromises()
    expect(elevate).toHaveBeenCalledWith(1)
    expect(markReadLocally).toHaveBeenCalledWith(1, true)
    expect(markAsRead).not.toHaveBeenCalled()
  })

  it('canElevate=false keeps the card and never calls SFL (guest accounts)', async () => {
    const w = mountStack({ canElevate: false })
    await (w.vm as any).commit('up')
    await flushPromises()
    expect(elevate).not.toHaveBeenCalled()
    expect(markAsRead).not.toHaveBeenCalled()
    expect(w.text()).toContain('card-1')
  })

  it('failed elevate keeps the card and shows an error', async () => {
    elevate.mockRejectedValueOnce(new Error('down'))
    const w = mountStack()
    await (w.vm as any).commit('up')
    await flushPromises()
    expect(showError).toHaveBeenCalled()
    expect(markAsRead).not.toHaveBeenCalled()
    expect(w.text()).toContain('card-1') // still on top
  })

  it('undo after save (right) unsaves and restores the card', async () => {
    const w = mountStack()
    await (w.vm as any).commit('right')
    await flushPromises()
    await (w.vm as any).undo()
    await flushPromises()
    expect(unsaveArticle).toHaveBeenCalledWith(1)
    expect(w.text()).toContain('card-1')
  })

  it('undo after elevate deletes the idea only when it was newly created', async () => {
    const w = mountStack()
    await (w.vm as any).commit('up')
    await flushPromises()
    await (w.vm as any).undo()
    await flushPromises()
    expect(unElevate).toHaveBeenCalledWith(1, 'idea-1', false)
  })

  it('a second commit during an in-flight commit is ignored', async () => {
    __setManualAnimations(true)
    const w = mountStack()
    const first = (w.vm as any).commit('left')
    const second = (w.vm as any).commit('right') // busy → no-op
    __resolveAnimations()
    await first
    await second
    await flushPromises()
    expect(markAsRead).toHaveBeenCalledTimes(1)
    expect(markAsRead).toHaveBeenCalledWith(1, true)
    expect(saveArticle).not.toHaveBeenCalled()
    expect(w.text()).toContain('card-2') // exactly one card left the deck
  })

  it('undo during an in-flight commit is a no-op (busy-guard with history populated)', async () => {
    // Step 1: commit card 1 (left = mark read) in auto mode so history has one entry.
    __setManualAnimations(false)
    const w = mountStack()
    await (w.vm as any).commit('left')
    await flushPromises()
    expect(markAsRead).toHaveBeenCalledWith(1, true)
    expect(w.text()).toContain('card-2')

    // Step 2: suspend card 2's fling — busy=true, animation pending.
    __setManualAnimations(true)
    const inflight = (w.vm as any).commit('right') // card 2, save, NOT awaited

    // Step 3: undo while busy → busy-guard must block it entirely
    // (an unblocked undo would reverse the read: markAsRead(1, false)).
    await (w.vm as any).undo()
    expect(markAsRead).not.toHaveBeenCalledWith(1, false)

    // Step 4: let the suspended animation complete.
    __resolveAnimations()
    await inflight
    await flushPromises()

    // Step 5: assert the in-flight commit landed, undo never fired, deck is clean.
    expect(markAsRead).not.toHaveBeenCalledWith(1, false)
    expect(saveArticle).toHaveBeenCalledWith(2)
    expect(w.text()).toContain('card-3') // cards 1 + 2 gone, 3 on top
  })
})
