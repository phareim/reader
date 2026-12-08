import type { FeedRig } from './types'
import {
  extractYouTubeVideoId,
  formatYouTubeDescriptionHtml,
  isYouTubeShort,
  youtubeCanonicalUrl,
  youtubeThumbnailUrl,
} from '~/utils/youtube'

/**
 * YouTube Atom feed rig (`youtube.com/feeds/videos.xml?channel_id=...` or
 * `playlist_id=...`).
 *
 * YouTube's feeds put video descriptions inside `<media:group><media:description>`
 * as plain text (with chapter timestamps and raw URLs) and thumbnails in
 * `<media:thumbnail>`. Scraping the YouTube watch page yields only a JS shell,
 * so this rig turns the feed description into calm chapter-linked HTML,
 * canonicalizes the watch URL, ensures an HD thumbnail, and sets
 * `fullTextComplete: true` so fulltext fetch never fires.
 */
export const youtubeRig: FeedRig = {
  id: 'youtube',
  hosts: ['youtube.com', 'youtu.be', 'm.youtube.com'],

  entry(item) {
    const videoId = extractYouTubeVideoId(item.url)
    if (!videoId) return item

    const short = isYouTubeShort(item.url)
    const rawDesc = (item.summary || item.content || '').trim()
    const cleanSummary = rawDesc
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 360)

    return {
      ...item,
      url: youtubeCanonicalUrl(videoId),
      imageUrl: item.imageUrl || youtubeThumbnailUrl(videoId),
      summary: cleanSummary || undefined,
      content: formatYouTubeDescriptionHtml(rawDesc, videoId, {
        author: item.author,
        isShort: short,
      }),
      fullTextComplete: true,
    }
  },
}
