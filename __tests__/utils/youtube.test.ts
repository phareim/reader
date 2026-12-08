import {
  directYouTubeFeedUrl,
  extractYouTubeChannelIdFromHtml,
  extractYouTubeVideoId,
  formatYouTubeDescriptionHtml,
  isYouTubeChannelPageUrl,
  isYouTubeShort,
  youtubeCanonicalUrl,
  youtubeThumbnailUrl,
} from '~/utils/youtube'
import { youtubeRig } from '~/server/utils/feedRigs/youtube'
import { rigForUrl } from '~/server/utils/feedRigs'

describe('YouTube URL utilities', () => {
  it('extracts 11-char video IDs from watch, youtu.be, shorts, embed, live, and mobile URLs', () => {
    const id = '2TFjTjwoOdc'
    expect(extractYouTubeVideoId(`https://www.youtube.com/watch?v=${id}&t=95s&si=abc`)).toBe(id)
    expect(extractYouTubeVideoId(`https://youtu.be/${id}?si=xyz`)).toBe(id)
    expect(extractYouTubeVideoId(`https://m.youtube.com/watch?v=${id}`)).toBe(id)
    expect(extractYouTubeVideoId(`https://www.youtube.com/shorts/${id}`)).toBe(id)
    expect(extractYouTubeVideoId(`https://www.youtube.com/live/${id}`)).toBe(id)
    expect(extractYouTubeVideoId(`https://www.youtube-nocookie.com/embed/${id}`)).toBe(id)
    expect(isYouTubeShort(`https://www.youtube.com/shorts/${id}`)).toBe(true)
    expect(isYouTubeShort(`https://www.youtube.com/watch?v=${id}`)).toBe(false)
    expect(extractYouTubeVideoId('https://www.youtube.com/@karpathy')).toBeNull()
    expect(extractYouTubeVideoId('https://example.com/watch?v=2TFjTjwoOdc')).toBeNull()
  })

  it('resolves direct channel and playlist feed URLs without hijacking watch URLs', () => {
    const ch = directYouTubeFeedUrl('https://www.youtube.com/channel/UCXUPKJO5MZQN11PqgIvyuvQ')
    expect(ch).toEqual({
      feedUrl: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXUPKJO5MZQN11PqgIvyuvQ',
      kind: 'channel',
      id: 'UCXUPKJO5MZQN11PqgIvyuvQ',
    })

    const pl = directYouTubeFeedUrl('https://www.youtube.com/playlist?list=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ')
    expect(pl?.feedUrl).toBe(
      'https://www.youtube.com/feeds/videos.xml?playlist_id=PLAqhIrjkxbuWI23v9cThsA9GvCAUhRvKZ',
    )

    // Watch URL with a list param is a single video, not a playlist subscription
    expect(directYouTubeFeedUrl('https://www.youtube.com/watch?v=2TFjTjwoOdc&list=PL1234567890')).toBeNull()
    expect(isYouTubeChannelPageUrl('https://www.youtube.com/@AndrejKarpathy')).toBe(true)
    expect(isYouTubeChannelPageUrl('https://www.youtube.com/@AndrejKarpathy/videos')).toBe(true)
  })

  it('extracts UC channel IDs from channel page HTML JSON', () => {
    const html = `<script>var ytInitialData = {"metadata":{"channelMetadataRenderer":{"externalId":"UCXUPKJO5MZQN11PqgIvyuvQ"}}};</script>`
    expect(extractYouTubeChannelIdFromHtml(html)).toBe('UCXUPKJO5MZQN11PqgIvyuvQ')
  })

  it('formats chapter timestamps as deep links, linkifies URLs, and drops hashtag spam', () => {
    const raw = [
      'A deep dive into modern LLMs.\nRead more at https://example.com/notes.',
      '00:00 Intro\n04:30 Attention\n1:02:10 Scaling laws',
      '#ai #llm #coding',
    ].join('\n\n')

    const html = formatYouTubeDescriptionHtml(raw, '2TFjTjwoOdc', { author: 'Karpathy' })
    expect(html).toContain('href="https://example.com/notes"')
    expect(html).toContain('href="https://www.youtube.com/watch?v=2TFjTjwoOdc&amp;t=270s"')
    expect(html).toContain('href="https://www.youtube.com/watch?v=2TFjTjwoOdc&amp;t=3730s"')
    expect(html).not.toContain('#llm')
  })

  it('youtubeRig canonicalizes URL, populates HD thumbnail, formats description, and marks fullTextComplete', () => {
    expect(rigForUrl('https://www.youtube.com/feeds/videos.xml?channel_id=UC123')?.id).toBe('youtube')
    const out = youtubeRig.entry!({
      guid: 'yt:video:2TFjTjwoOdc',
      title: 'Deep Dive into LLMs',
      url: 'https://youtu.be/2TFjTjwoOdc?si=abc',
      author: 'Andrej Karpathy',
      summary: '00:00 Intro\n05:00 Pretraining',
    })
    expect(out.url).toBe(youtubeCanonicalUrl('2TFjTjwoOdc'))
    expect(out.imageUrl).toBe(youtubeThumbnailUrl('2TFjTjwoOdc'))
    expect(out.fullTextComplete).toBe(true)
    expect(out.content).toContain('&amp;t=300s')
  })
})
