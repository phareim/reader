# reader-tts

HTTP wrapper around hosted + local SlopCore voice synthesis for The Reader's
"Listen" (read-aloud) button — the Cloudflare Worker can't speak gRPC or reach
Sleeper's read-only SQLite / Colab Studio 3 socket directly, so it proxies
`/api/tts*` here.

## Backends (routed per request)

- **SlopCore cast voices** (`speaker="slopcore:<handle>"` or `<handle>` — read
  live and strictly read-only from `/mnt/HC_Volume_105036150/petter/slopcore-data/slopcore.sqlite`):
  - **Studio 3 Chatterbox-Turbo** (Colab Blackwell `:8094` over `/tmp/colab-ssh-ltx25.sock`) → `audio/mpeg` (128 kbps loudnorm MP3) — used for English / non-Scandinavian text whenever Studio 3 is awake ($0, ~0.8–1.5 s per passage).
  - **OpenAI `gpt-4o-mini-tts` with character persona** → `audio/mpeg` — used for Norwegian/Scandinavian text and as automatic fallback when Studio 3 is asleep, pairing each character's mapped voice (`shimmer`/`nova`/`coral`/`ash`/`echo`) with their `voice_signature`.
  - Synthesized SlopCore chunks are cached on disk (`/mnt/HC_Volume_105036150/petter/reader-tts-cache`, 200 MB LRU cap).
- **Standard / default voice** (when `speaker` is omitted or `"default"`):
  - **NVIDIA Magpie TTS Multilingual** (free-tier NIM, gRPC at `grpc.nvcf.nvidia.com:443`) → `audio/wav`.
  - **OpenAI `gpt-4o-mini-tts`** → `audio/mpeg` — when text looks Scandinavian (`æ/ø/å`, Norwegian stopwords ≥ 0.15, or `language_code` in `no/nb/nn/da/sv`).

**Sleeper-only** (like the collectors in `scripts/`). Runs under PM2 as
`reader-tts` on port **3015**, proxied at `sleeper.phareim.no/reader-tts/`.

## API

- `GET /health` — open; `{ok, service, uptime_ms, synth_count, default_voice, norwegian_backend, studio3_live, slopcore_cast_count}`
- `GET /voices` — Bearer `READER_TTS_KEY`; `{studio3Live, voices}` listing active SlopCore cast + Standard
- `GET /voices/<handle>/avatar` — Bearer `READER_TTS_KEY`; cached `128×128` WebP portrait
- `POST /synthesize` — Bearer `READER_TTS_KEY`; body `{text (≤3000 chars), speaker?, voice?, language_code?}` → `audio/mpeg` or `audio/wav` with `X-TTS-Engine`, `X-TTS-Speaker`, `X-TTS-Cache` headers

## Setup

```bash
cd ~/github/reader/tts
python3 -m venv .venv
./.venv/bin/pip install -r requirements.txt

# Env (never in the repo):
cat > ~/.config/reader-tts/env <<EOF
NVIDIA_API_KEY=nvapi-...
READER_TTS_KEY=$(openssl rand -hex 32)
OPENAI_API_KEY=sk-...          # Norwegian + SlopCore cloud fallback
# OPENAI_TTS_MODEL=gpt-4o-mini-tts
# OPENAI_TTS_VOICE=nova
EOF
chmod 600 ~/.config/reader-tts/env

pm2 start ecosystem.config.cjs && pm2 save   # clean environment; keys come from the env file
```

The same `READER_TTS_KEY` value goes into the Reader Worker as the
`NUXT_TTS_API_KEY` secret (`npx wrangler secret put NUXT_TTS_API_KEY`).

## Notes

- Request validation, SlopCore cast loading, routing, fallback, and caching are tested without Flask, Riva, or network: `python3 tts/test_server.py`.
- `ä/ö` deliberately do NOT trigger the Scandinavian route (so German stays on Magpie).
