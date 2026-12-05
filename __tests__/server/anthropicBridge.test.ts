import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  parseAnthropicListing,
  parseAlignmentHome,
  renderBridgeRss,
  decodeFlightPayload,
  bridgeSectionForUrl,
  BRIDGE_ITEM_CAP
} from '~/server/utils/anthropicBridge'

describe('bridgeSectionForUrl', () => {
  it('recognizes our own bridge feed URLs (a Worker cannot fetch itself)', () => {
    expect(bridgeSectionForUrl('https://reader.phareim.no/api/bridge/anthropic/news')).toBe('news')
    expect(bridgeSectionForUrl('https://reader.phareim.no/api/bridge/anthropic/engineering/')).toBe('engineering')
    expect(bridgeSectionForUrl('http://localhost:3000/api/bridge/anthropic/alignment')).toBe('alignment')
  })

  it('ignores foreign hosts, unknown sections, and junk', () => {
    expect(bridgeSectionForUrl('https://example.com/api/bridge/anthropic/news')).toBeNull()
    expect(bridgeSectionForUrl('https://reader.phareim.no/api/bridge/anthropic/red')).toBeNull()
    expect(bridgeSectionForUrl('https://transformer-circuits.pub/feed.xml')).toBeNull()
    expect(bridgeSectionForUrl('not a url')).toBeNull()
  })
})

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures', name), 'utf8')

describe('decodeFlightPayload', () => {
  it('decodes and concatenates [1,"…"] flight chunks', () => {
    const html = '<script>self.__next_f.push([1,"{\\"a\\":1,"])</script>' +
      '<script>self.__next_f.push([1,"\\"b\\":2}"])</script>'
    expect(decodeFlightPayload(html)).toBe('{"a":1,"b":2}')
  })

  it('skips malformed chunks without losing the rest', () => {
    const html = 'self.__next_f.push([1,"good"])'
    expect(decodeFlightPayload(html)).toBe('good')
    expect(decodeFlightPayload('no flight here')).toBe('')
  })
})

describe('parseAnthropicListing — news', () => {
  const html = fixture('anthropic-news-listing.html')

  it('extracts the listed articles with flight titles, dates, summaries, and card images', () => {
    const items = parseAnthropicListing(html, 'news')
    expect(items.length).toBe(4)
    const opus = items.find((i) => i.url.endsWith('/news/claude-opus-5'))
    expect(opus?.title).toBe('Introducing Claude Opus 5')
    expect(opus?.publishedAt).toBe('2026-07-24T17:00:00.000Z')
    expect(opus?.summary).toBeTruthy()
    expect(opus?.imageUrl).toMatch(/^https:\/\/cdn\.sanity\.io\//)
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/www\.anthropic\.com\/news\/[a-z0-9-]+$/)
    }
  })

  it('orders dated items newest first', () => {
    const dates = parseAnthropicListing(html, 'news').map((i) => i.publishedAt ?? '')
    expect([...dates].sort().reverse()).toEqual(dates)
  })

  it('fails soft to an empty list on non-listing HTML', () => {
    expect(parseAnthropicListing('<html><body>maintenance</body></html>', 'news')).toEqual([])
    expect(parseAnthropicListing('', 'news')).toEqual([])
  })
})

describe('parseAnthropicListing — engineering', () => {
  it('reads engineeringArticle flight objects (dates, cardImage)', () => {
    const items = parseAnthropicListing(fixture('anthropic-engineering-listing.html'), 'engineering')
    expect(items.length).toBe(3)
    const contain = items.find((i) => i.url.endsWith('/engineering/how-we-contain-claude'))
    expect(contain?.title).toBe('How we contain Claude across products')
    expect(contain?.publishedAt).toBe('2026-05-25T00:00:00.000Z')
    expect(contain?.imageUrl).toMatch(/^https:\/\/cdn\.sanity\.io\//)
  })
})

describe('parseAnthropicListing — 2026 unified article flight schema', () => {
  const wrapFlight = (payload: unknown) =>
    `<html><body><script>self.__next_f.push([1,${JSON.stringify(JSON.stringify(payload))}])</script></body></html>`

  it('extracts news cards with _id before _type, resolves linkedUrl, and ignores compact related stubs', () => {
    const html = wrapFlight({
      items: [
        {
          _id: 'id-1',
          _type: 'article',
          articleType: 'news',
          title: 'Joint statement on cryptography ',
          slug: { current: 'joint-statement-cryptography' },
          publishedOn: '2026-12-05',
          summary: 'Recent advances in cryptography.',
          linkedUrl: null,
          cardImage: null,
        },
        {
          _id: 'id-2',
          _type: 'article',
          articleType: 'news',
          title: 'Introducing Claude Fable 5.2',
          slug: { current: 'claude-fable-and-mythos-5-2' },
          publishedOn: '2026-11-09',
          summary: 'New models.',
          linkedUrl: '/claude-fable-and-mythos-5-2',
          cardImage: { url: 'https://assets.claude.com/fable.jpg' },
        },
        // Compact relatedArticle stub (no summary/cardImage/hero) — must be skipped
        {
          _id: 'stub-1',
          _type: 'article',
          articleType: 'research',
          title: 'Unrelated stub',
          slug: { current: 'unrelated-stub' },
          publishedOn: '2026-12-01',
          category: 'Science',
        },
      ],
    })

    const items = parseAnthropicListing(html, 'news')
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      title: 'Joint statement on cryptography',
      url: 'https://www.anthropic.com/news/joint-statement-cryptography',
      publishedAt: '2026-12-05T00:00:00.000Z',
      summary: 'Recent advances in cryptography.',
    })
    expect(items[1]).toMatchObject({
      title: 'Introducing Claude Fable 5.2',
      url: 'https://www.anthropic.com/claude-fable-and-mythos-5-2',
      imageUrl: 'https://assets.claude.com/fable.jpg',
    })
  })

  it('extracts engineering cards from flight even when static DOM anchors are absent', () => {
    const html = wrapFlight({
      items: [
        {
          _id: 'eng-1',
          _type: 'article',
          articleType: 'research',
          cardTeams: [{ title: 'Engineering', slug: 'engineering' }],
          title: 'Migrating our Messages API to Rust',
          slug: { current: 'migrating-api-to-rust' },
          publishedOn: '2026-11-25',
          summary: 'Python to Rust migration.',
          cardImage: { url: 'https://assets.claude.com/rust.jpg' },
        },
      ],
    })

    const items = parseAnthropicListing(html, 'engineering')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      title: 'Migrating our Messages API to Rust',
      url: 'https://www.anthropic.com/engineering/migrating-api-to-rust',
      publishedAt: '2026-11-25T00:00:00.000Z',
      imageUrl: 'https://assets.claude.com/rust.jpg',
    })
  })
})

describe('parseAlignmentHome', () => {
  const html = fixture('anthropic-alignment-home.html')

  it('extracts note entries with titles, resolved URLs, and summaries', () => {
    const items = parseAlignmentHome(html)
    expect(items.length).toBeGreaterThanOrEqual(5)
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/alignment\.anthropic\.com\/20\d\d\//)
      expect(item.title).toBeTruthy()
    }
  })

  it('associates month dividers with the notes that follow them', () => {
    const items = parseAlignmentHome(html)
    const july = items.find((i) => i.url.includes('agentic-misalignment-summer-2026'))
    const june = items.find((i) => i.url.includes('diffuse-ai-control'))
    expect(july?.publishedAt).toBe('2026-07-01T00:00:00.000Z')
    expect(june?.publishedAt).toBe('2026-06-01T00:00:00.000Z')
  })

  it('fails soft to an empty list on unexpected HTML', () => {
    expect(parseAlignmentHome('<html><body><p>nothing</p></body></html>')).toEqual([])
  })
})

describe('renderBridgeRss', () => {
  const channel = { title: 'Anthropic News', link: 'https://www.anthropic.com/news', description: 'Bridge' }

  it('renders escaped RSS 2.0 with pubDate, description, and media:content', () => {
    const xml = renderBridgeRss(channel, [{
      title: 'Ampersands & <angles>',
      url: 'https://www.anthropic.com/news/a?b=1&c=2',
      publishedAt: '2026-07-24T17:00:00.000Z',
      summary: 'A "quoted" summary',
      imageUrl: 'https://cdn.sanity.io/x.png'
    }])
    expect(xml).toContain('<title>Ampersands &amp; &lt;angles&gt;</title>')
    expect(xml).toContain('<link>https://www.anthropic.com/news/a?b=1&amp;c=2</link>')
    expect(xml).toContain('<guid isPermaLink="true">')
    expect(xml).toContain('<pubDate>Fri, 24 Jul 2026 17:00:00 GMT</pubDate>')
    expect(xml).toContain('<description>A &quot;quoted&quot; summary</description>')
    expect(xml).toContain('<media:content url="https://cdn.sanity.io/x.png" medium="image"/>')
    expect(xml).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>/)
  })

  it('omits optional fields when absent and caps the item count', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      title: `Item ${i}`,
      url: `https://www.anthropic.com/news/item-${i}`
    }))
    const xml = renderBridgeRss(channel, many)
    expect((xml.match(/<item>/g) ?? []).length).toBe(BRIDGE_ITEM_CAP)
    expect(xml).not.toContain('<pubDate>')
    expect(xml).not.toContain('<media:content')
  })
})
