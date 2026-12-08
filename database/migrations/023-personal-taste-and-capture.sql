-- Personal taste ranking, cross-source deduping, skip signals, and surfacing
-- metadata (migration 023). Mirror every column and table into
-- database/d1-schema.sql for fresh installs.

ALTER TABLE "Article" ADD COLUMN taste_score REAL;
ALTER TABLE "Article" ADD COLUMN taste_reasons TEXT;
ALTER TABLE "Article" ADD COLUMN skipped_at TEXT;
ALTER TABLE "Article" ADD COLUMN canonical_article_id INTEGER;
ALTER TABLE "Article" ADD COLUMN also_in TEXT;

-- Per-user transparent personal taste model trained from Reader stars,
-- highlights, saves, deep reads, skips, fades, and (for personal accounts)
-- recent SFL saves. Stored as compact JSON (~10-25 KB) so Worker scoring
-- takes <1 ms with zero external API calls.
CREATE TABLE IF NOT EXISTS "TasteProfile" (
  user_id TEXT PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  model_json TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  overrides_json TEXT,
  morning_threshold REAL NOT NULL DEFAULT 52,
  trained_at TEXT NOT NULL,
  updated_at TEXT DEFAULT (CURRENT_TIMESTAMP)
);

CREATE INDEX IF NOT EXISTS idx_article_url_norm ON "Article"(url_norm);
CREATE INDEX IF NOT EXISTS idx_article_canonical ON "Article"(canonical_article_id) WHERE canonical_article_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_article_unread_taste ON "Article"(is_read, canonical_article_id, taste_score DESC) WHERE is_read = 0 AND canonical_article_id IS NULL;
