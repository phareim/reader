# Cloudflare D1 Schema

This directory contains the canonical D1 schema (`d1-schema.sql`) and numbered migrations (`migrations/NNN-*.sql`).

## Schema Workflow

- **Production updates** ship via numbered files in `database/migrations/` (applied automatically by `.github/workflows/deploy.yml` before `wrangler deploy`). Never run `d1-schema.sql` against the live remote database.
- **Fresh installs / local dev**: mirror every migration into `database/d1-schema.sql`, and verify with `wrangler d1 migrations apply reader-service --local` or `sqlite3 :memory: < database/d1-schema.sql`.
- **Timestamps**: `Feed.updated_at` and `User.updated_at` are updated inline in SQL (`SET ..., updated_at = CURRENT_TIMESTAMP`); the old `BEFORE UPDATE` recursive triggers were removed in migration `022-perf-indexes-and-drop-triggers.sql`.

## Key Tables

- `User`, `session`, `auth_attempt` — accounts, shared `.phareim.no` SSO sessions, auth rate limiting
- `Feed`, `Tag`, `FeedTag` — subscriptions, per-feed deck half-life, tags
- `Article`, `ArticleFts` — article metadata, R2 `content_key`, FTS5 full-text index
- `SavedArticle`, `SavedArticleTag` — Shelf items and tags
- `Highlight`, `GoodRead` — highlighted passages/notes and starred reads
- `LinkedSource` — X / Reddit / HN / GitHub Found integrations
- `DiscoverCandidate`, `DiscoverEdge`, `DiscoverCrawl` — blogroll-graph recommendations
