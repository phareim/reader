-- Performance indexes (verified via EXPLAIN QUERY PLAN) and removal of
-- self-updating BEFORE UPDATE triggers that doubled D1 writes on Feed/User.
--
-- 1. Highlight(user_id, created_at DESC, id DESC): eliminates full-article
--    scan on GET /api/highlights and every CommandPalette search keystroke.
-- 2. FeedTag(tag_id) & SavedArticleTag(tag_id): eliminates join-table scans
--    in /api/feeds, /api/tags, and /api/saved-articles/counts.
-- 3. Partial indexes for shelf "Continue reading" (inProgress=true) and
--    30-min interest scoring (is_read=0 AND interest IS NULL).
-- 4. Composite Article(feed_id, is_read, published_at DESC) superseding
--    idx_article_feed_id_is_read.
-- 5. Feed(is_active, kind, last_fetched_at ASC) for sync-stale,
--    DiscoverCandidate(user_id, feed_url_norm) for resolve stage, and
--    auth_attempt(ip, attempted_at) for IP rate limiting.
-- 6. Drop redundant indexes duplicating UNIQUE constraints and drop
--    BEFORE UPDATE triggers (callers set updated_at inline).

CREATE INDEX IF NOT EXISTS idx_highlight_user_created
  ON "Highlight"(user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_feed_tag_tag_id
  ON "FeedTag"(tag_id);

CREATE INDEX IF NOT EXISTS idx_saved_article_tag_tag_id
  ON "SavedArticleTag"(tag_id);

CREATE INDEX IF NOT EXISTS idx_article_in_progress
  ON "Article"(is_read, read_progress, feed_id)
  WHERE is_read = 0 AND read_progress > 0;

CREATE INDEX IF NOT EXISTS idx_article_unscored_unread
  ON "Article"(is_read, interest, published_at DESC)
  WHERE is_read = 0 AND interest IS NULL;

CREATE INDEX IF NOT EXISTS idx_article_feed_read_pub
  ON "Article"(feed_id, is_read, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_feed_active_kind_fetched
  ON "Feed"(is_active, kind, last_fetched_at ASC);

CREATE INDEX IF NOT EXISTS idx_discover_candidate_user_feed_norm
  ON "DiscoverCandidate"(user_id, feed_url_norm);

CREATE INDEX IF NOT EXISTS idx_auth_attempt_ip_time
  ON "auth_attempt"(ip, attempted_at);

DROP INDEX IF EXISTS idx_article_feed_id_is_read;
DROP INDEX IF EXISTS idx_session_token;
DROP INDEX IF EXISTS idx_tag_user_id;
DROP INDEX IF EXISTS idx_feed_user_id;

DROP TRIGGER IF EXISTS update_feed_updated_at;
DROP TRIGGER IF EXISTS update_user_updated_at;
