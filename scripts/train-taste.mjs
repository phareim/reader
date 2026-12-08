#!/usr/bin/env node
/**
 * Personal taste training & cross-source dedup sweep — calls the Worker's
 * internal `POST /api/internal/train-taste` endpoint. Runs on a systemd user
 * timer on Sleeper (`scripts/systemd/reader-train-taste.{service,timer}`).
 *
 * Reads ~/.config/reader/env for READER_API_URL and READER_CRON_KEY.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function loadEnv(path) {
  const out = {}
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/)
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  } catch {
    // missing file — fall through to the check below
  }
  return out
}

const env = loadEnv(join(homedir(), '.config', 'reader', 'env'))
const apiUrl = (env.READER_API_URL || 'https://reader.phareim.no').replace(/\/$/, '')
const cronKey = env.READER_CRON_KEY

if (!cronKey) {
  console.error('READER_CRON_KEY missing from ~/.config/reader/env')
  process.exit(1)
}

const res = await fetch(`${apiUrl}/api/internal/train-taste`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${cronKey}` },
  signal: AbortSignal.timeout(120_000),
})

if (!res.ok) {
  console.error(`train-taste failed: ${res.status} ${await res.text().catch(() => '')}`)
  process.exit(1)
}

const body = await res.json()
console.log(
  `trained ${body.users} user(s): scored ${body.scored} article(s), folded ${body.duplicatesFolded} cross-source duplicate(s)`,
)
