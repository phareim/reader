#!/usr/bin/env python3
"""reader-tts — HTTP TTS & SlopCore cast narrator service for The Reader.

The Reader Worker (reader.phareim.no) can't speak gRPC or reach Sleeper's local
SQLite/Colab sockets directly, so this service sits on Sleeper and exposes:

- GET  /health                    — open; service status + Studio 3 probe summary
- GET  /voices                    — Bearer auth; SlopCore active cast + Standard voice
- GET  /voices/<handle>/avatar    — Bearer auth; 128×128 WebP portrait for a cast member
- POST /synthesize                — Bearer auth; {"text", "speaker"?, "voice"?, "language_code"?}
                                    -> audio bytes (audio/mpeg or audio/wav) + X-TTS-* headers

Routing per request:
- SlopCore cast speaker (e.g. speaker="mila" or "slopcore:mila"):
  1. English / non-Scandinavian when Colab Studio 3 Chatterbox-Turbo (:8094) is live:
     synthesizes in the character's actual cloned voice ($0 on Blackwell GPU),
     loudness-normalized and encoded to 128 kbps MP3.
  2. Norwegian / Scandinavian text (or fallback when Studio 3 is asleep/unavailable):
     OpenAI gpt-4o-mini-tts with the character's mapped voice + voice_signature persona.
  3. Last-resort fallback if OpenAI is unavailable: NVIDIA Magpie.
- Default / unspecified speaker (backward compatible):
  1. Scandinavian text (æ/ø/å, Norwegian stopwords ≥ 0.15, or language_code no/nb/nn/da/sv):
     OpenAI gpt-4o-mini-tts -> audio/mpeg.
  2. Everything else: NVIDIA Magpie (free-tier NIM gRPC) -> audio/wav.

Auth: `Authorization: Bearer $READER_TTS_KEY`. Env is loaded from
~/.config/reader-tts/env with override semantics.
Runs under PM2 as `reader-tts` on port 3015, proxied at sleeper.phareim.no/reader-tts/.
"""
import base64
import hashlib
import hmac
import io
import json
import mimetypes
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

ENV_FILE = os.environ.get("READER_TTS_ENV_FILE", os.path.expanduser("~/.config/reader-tts/env"))


def load_env() -> None:
    if not os.path.exists(ENV_FILE):
        return
    with open(ENV_FILE) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ[key.strip()] = value.strip().strip('"').strip("'")


load_env()

NVIDIA_API_KEY = os.environ.get("NVIDIA_API_KEY", "")
READER_TTS_KEY = os.environ.get("READER_TTS_KEY", "")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
OPENAI_TTS_MODEL = os.environ.get("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")
OPENAI_TTS_VOICE = os.environ.get("OPENAI_TTS_VOICE", "nova")
PORT = int(os.environ.get("PORT", "3015"))

SLOPCORE_DB_PATH = os.environ.get(
    "SLOPCORE_DB_PATH",
    "/mnt/HC_Volume_105036150/petter/slopcore-data/slopcore.sqlite",
)
STUDIO3_SSH_CTL = os.environ.get("STUDIO3_SSH_CTL", "/tmp/colab-ssh-ltx25.sock")
STUDIO3_ACTIVITY_FILE = os.environ.get("STUDIO3_ACTIVITY_FILE", "/tmp/colab-heavy-activity-ltx25")
STUDIO3_VOICE_PORT = int(os.environ.get("STUDIO3_VOICE_PORT", "8094"))

DEFAULT_CACHE_ROOT = "/mnt/HC_Volume_105036150/petter/reader-tts-cache"
CACHE_DIR = os.environ.get(
    "READER_TTS_CACHE_DIR",
    DEFAULT_CACHE_ROOT if os.path.isdir("/mnt/HC_Volume_105036150/petter") else os.path.join(tempfile.gettempdir(), "reader-tts-cache"),
)
MAX_AUDIO_CACHE_BYTES = 200 * 1024 * 1024  # 200 MB LRU cap

# magpie-tts-multilingual on build.nvidia.com (NVIDIA Cloud Functions id)
FUNCTION_ID = "877104f7-e885-42b9-8de8-f6e4c6303969"
GRPC_URI = "grpc.nvcf.nvidia.com:443"
DEFAULT_VOICE = "Magpie-Multilingual.EN-US.Aria"
DEFAULT_LANGUAGE = "en-US"
SAMPLE_RATE_HZ = 22050
MAX_CHARS = 3000
CHATTERBOX_SAFE_CHUNK_CHARS = 320

if not NVIDIA_API_KEY or not READER_TTS_KEY:
    print(
        f"fatal: NVIDIA_API_KEY and READER_TTS_KEY must be set (in {ENV_FILE})",
        file=sys.stderr,
    )
    sys.exit(1)
if not OPENAI_API_KEY:
    print("warn: OPENAI_API_KEY not set — Norwegian text will fall back to Magpie")

import riva.client  # noqa: E402
from flask import Flask, jsonify, request  # noqa: E402

app = Flask(__name__)
started_at = time.time()
synth_count = 0
_service = None
_cache_lock = threading.Lock()
_studio3_lock = threading.Lock()
_studio3_probe_cache: dict = {"checked_at": 0.0, "live": False, "voices": [], "gpu": None}
_cast_cache: dict = {"mtime": -1.0, "path": "", "members": []}

# OpenAI voice mapping matching radio-fixer's slopcore-bridge.mjs
OPENAI_VOICE_BY_HANDLE = {
    "mila": "shimmer",
    "mila.strand": "shimmer",
    "liv": "nova",
    "liv.solberg": "nova",
    "angie": "coral",
    "angie.vale": "coral",
    "george": "ash",
    "george.kane": "ash",
    "brad": "echo",
    "brad.mercer": "echo",
}

CAST_SORT_PRIORITY = {
    "mila": 0,
    "mila.strand": 0,
    "liv": 1,
    "liv.solberg": 1,
    "george": 2,
    "george.kane": 2,
    "brad": 3,
    "brad.mercer": 3,
    "angie": 4,
    "angie.vale": 4,
}


def get_service(fresh: bool = False) -> "riva.client.SpeechSynthesisService":
    global _service
    if _service is None or fresh:
        auth = riva.client.Auth(
            uri=GRPC_URI,
            use_ssl=True,
            metadata_args=[
                ["function-id", FUNCTION_ID],
                ["authorization", f"Bearer {NVIDIA_API_KEY}"],
            ],
        )
        _service = riva.client.SpeechSynthesisService(auth)
    return _service


# ── Language routing ─────────────────────────────────────────────────────────
SCANDI_CHARS = set("æøåÆØÅ")
NORWEGIAN_WORDS = frozenset(
    """og ikke jeg på til av med som det er en et han hun vi du kan skal å om
    seg hva når være blir ble hadde etter også fra meg deg noe dette denne
    eller sier får mellom mot år nå hvor hvis hvordan mange andre bare mer
    så da vil har man sin sitt sine våre norsk norske""".split()
)

SCANDI_LANGS = ("no", "nb", "nn", "da", "sv")


def looks_norwegian(text: str) -> bool:
    if any(c in SCANDI_CHARS for c in text):
        return True
    words = re.findall(r"[a-zA-ZæøåÆØÅ]+", text.lower())
    if len(words) < 6:
        return False
    hits = sum(1 for w in words if w in NORWEGIAN_WORDS)
    return hits / len(words) >= 0.15


def wants_openai(text: str, language: str | None) -> bool:
    if language:
        return language.lower().split("-")[0] in SCANDI_LANGS
    return looks_norwegian(text)


# ── Read-only SlopCore cast bridge ───────────────────────────────────────────
def _summarize_voice_tagline(voice_sig: str) -> str:
    """Distill a concise 1-line UI tagline from a SlopCore voice_signature."""
    raw = re.sub(r"\s+", " ", (voice_sig or "").strip())
    if not raw:
        return "SlopCore narrator"
    # Strip verbose age phrases like "25-year-old " and trailing "with ..." details.
    cleaned = re.sub(r"\b\d{2}-year-old\s+", "", raw)
    first_sent = cleaned.split(".")[0].strip()
    core = re.split(r"\s+with\s+", first_sent, maxsplit=1)[0].strip(" ,;:-")
    if 14 <= len(core) <= 58:
        return core
    target = core if len(core) > 58 else first_sent
    if len(target) <= 58:
        return target
    # Cut cleanly at the last word boundary within 56 chars
    cut = target[:57].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (cut or target[:56]).rstrip(" ,;:-") + "…"


def load_slopcore_cast() -> list[dict]:
    """Read active SlopCore cast strictly read-only from slopcore.sqlite."""
    db_path = SLOPCORE_DB_PATH
    if not db_path or not os.path.isfile(db_path):
        return []
    try:
        mtime = os.path.getmtime(db_path)
    except OSError:
        return []
    if _cast_cache["path"] == db_path and _cast_cache["mtime"] == mtime:
        return _cast_cache["members"]

    conn = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT handle, display_name, accent_color, secondary_color,
                   voice_signature, consistency_rig_json, followers_count
            FROM accounts
            WHERE COALESCE(is_retired, 0) = 0
            ORDER BY followers_count DESC, handle ASC
            """
        ).fetchall()
        ref_rows = conn.execute(
            """
            SELECT account_handle, slot, kind, local_path, checkpoint_file
            FROM character_references
            WHERE is_active = 1
            ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()
    except Exception as err:  # noqa: BLE001
        print(f"warn: could not read slopcore cast DB: {err}", file=sys.stderr)
        return []
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass

    refs_by_handle: dict[str, list] = {}
    for ref in ref_rows:
        refs_by_handle.setdefault(ref["account_handle"], []).append(ref)

    members = []
    for row in rows:
        handle = str(row["handle"] or "").strip()
        if not handle:
            continue
        try:
            rig = json.loads(row["consistency_rig_json"] or "{}")
            if not isinstance(rig, dict):
                rig = {}
        except Exception:  # noqa: BLE001
            rig = {}

        refs = refs_by_handle.get(handle, [])
        hero_img = next(
            (r for r in refs if r["kind"] == "image" and r["slot"] == "hero_closeup" and r["local_path"] and os.path.isfile(r["local_path"])),
            None,
        ) or next(
            (r for r in refs if r["kind"] == "image" and r["local_path"] and os.path.isfile(r["local_path"])),
            None,
        )
        audio_ref = next(
            (r for r in refs if r["kind"] == "audio" and r["local_path"] and os.path.isfile(r["local_path"])),
            None,
        )

        voice_sig = str(row["voice_signature"] or rig.get("voiceDescription") or "").strip()
        chatterbox_id = str(rig.get("geminiVoiceId") or (audio_ref["checkpoint_file"] if audio_ref else "") or "").strip()
        if not chatterbox_id and audio_ref:
            chatterbox_id = f"chatterbox-{handle.split('.')[0]}"

        display_name = str(row["display_name"] or handle).strip()
        first_name = display_name.split()[0].strip("\"'") if display_name else handle
        is_male = bool(re.search(r"\b(male|baritone|tenor|man|guy)\b", voice_sig, re.I))
        openai_voice = OPENAI_VOICE_BY_HANDLE.get(handle.lower(), "echo" if is_male else "nova")

        members.append(
            {
                "id": f"slopcore:{handle}",
                "handle": handle,
                "name": display_name,
                "firstName": first_name,
                "accentColor": str(row["accent_color"] or "#d4f851"),
                "tagline": _summarize_voice_tagline(voice_sig),
                "voiceSignature": voice_sig,
                "chatterboxId": chatterbox_id,
                "openaiVoice": openai_voice,
                "localAvatarPath": hero_img["local_path"] if hero_img else "",
                "localVoiceAnchorPath": audio_ref["local_path"] if audio_ref else "",
                "hasAvatar": bool(hero_img),
                "hasVoiceAnchor": bool(audio_ref or chatterbox_id.startswith("chatterbox-")),
                "_sortPriority": CAST_SORT_PRIORITY.get(handle.lower(), 10),
                "_followers": int(row["followers_count"] or 0),
            }
        )

    members.sort(key=lambda m: (m["_sortPriority"], -m["_followers"], m["handle"]))
    _cast_cache.update({"mtime": mtime, "path": db_path, "members": members})
    return members


def resolve_slopcore_speaker(speaker_raw: str | None) -> dict | None:
    """Resolve a speaker string ('mila', 'slopcore:mila', 'chatterbox-mila') to a cast member."""
    if not speaker_raw or not isinstance(speaker_raw, str):
        return None
    needle = speaker_raw.strip().lower()
    if not needle or needle == "default":
        return None
    if needle.startswith("slopcore:"):
        needle = needle[len("slopcore:"):]
    if needle.startswith("@"):
        needle = needle[1:]
    for member in load_slopcore_cast():
        if member["handle"].lower() == needle:
            return member
        if member["chatterboxId"].lower() == needle:
            return member
        if member["firstName"].lower() == needle:
            return member
    return None


# ── Studio 3 Blackwell Chatterbox-Turbo bridge ───────────────────────────────
def _touch_studio3_activity() -> None:
    try:
        Path(STUDIO3_ACTIVITY_FILE).touch(exist_ok=True)
    except OSError:
        pass


def probe_studio3_voice(force: bool = False) -> dict:
    """Fast cached probe of Colab Studio 3's Chatterbox-Turbo worker (:8094)."""
    now = time.time()
    with _studio3_lock:
        if not force and (now - _studio3_probe_cache["checked_at"]) < 20.0:
            return {
                "live": _studio3_probe_cache["live"],
                "voices": list(_studio3_probe_cache["voices"]),
                "gpu": _studio3_probe_cache["gpu"],
            }

    result = {"live": False, "voices": [], "gpu": None}
    if STUDIO3_SSH_CTL and os.path.exists(STUDIO3_SSH_CTL):
        try:
            proc = subprocess.run(
                [
                    "ssh",
                    "-S",
                    STUDIO3_SSH_CTL,
                    "-o",
                    "ControlMaster=no",
                    "-o",
                    "ConnectTimeout=2",
                    "-o",
                    "BatchMode=yes",
                    "root@colab",
                    f"curl -sf --max-time 2 http://127.0.0.1:{STUDIO3_VOICE_PORT}/health",
                ],
                capture_output=True,
                text=True,
                timeout=3.5,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                data = json.loads(proc.stdout.strip())
                if data.get("ok"):
                    result = {
                        "live": True,
                        "voices": list(data.get("voices") or []),
                        "gpu": data.get("gpu"),
                    }
        except Exception:  # noqa: BLE001
            pass

    with _studio3_lock:
        _studio3_probe_cache.update({"checked_at": time.time(), **result})
    return result


def _split_for_chatterbox(text: str, max_chars: int = CHATTERBOX_SAFE_CHUNK_CHARS) -> list[str]:
    """Ensure every Chatterbox-Turbo call stays inside its optimal prosody length."""
    cleaned = re.sub(r"\s+", " ", text).strip()
    if len(cleaned) <= max_chars:
        return [cleaned] if cleaned else []
    sentences = re.split(r"(?<=[.!?…])\s+", cleaned)
    pieces: list[str] = []
    cur = ""
    for sent in sentences:
        if len(sent) > max_chars:
            # Hard-split long sentence on clause/word boundaries
            words = sent.split(" ")
            for w in words:
                if not cur:
                    cur = w
                elif len(cur) + 1 + len(w) <= max_chars:
                    cur = f"{cur} {w}"
                else:
                    pieces.append(cur)
                    cur = w
        elif not cur:
            cur = sent
        elif len(cur) + 1 + len(sent) <= max_chars:
            cur = f"{cur} {sent}"
        else:
            pieces.append(cur)
            cur = sent
    if cur:
        pieces.append(cur)
    return pieces


def _call_studio3_tts_once(
    text: str,
    chatterbox_id: str,
    installed_voices: list[str],
    ref_audio_path: str = "",
) -> bytes:
    """Invoke Studio 3 Chatterbox-Turbo /tts over the existing SSH ControlMaster socket."""
    payload: dict = {"text": text, "temperature": 0.78}
    cid = (chatterbox_id or "").strip().lower()
    if cid and cid in [v.lower() for v in installed_voices]:
        payload["voiceId"] = cid
    elif ref_audio_path and os.path.isfile(ref_audio_path):
        payload["refAudioBase64"] = base64.b64encode(Path(ref_audio_path).read_bytes()).decode("ascii")
    elif cid:
        payload["voiceId"] = cid

    _touch_studio3_activity()
    proc = subprocess.run(
        [
            "ssh",
            "-S",
            STUDIO3_SSH_CTL,
            "-o",
            "ControlMaster=no",
            "-o",
            "ConnectTimeout=4",
            "-o",
            "BatchMode=yes",
            "root@colab",
            f'curl -sS --max-time 45 -X POST -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:{STUDIO3_VOICE_PORT}/tts',
        ],
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True,
        timeout=50,
        check=False,
    )
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()[:200]
        raise RuntimeError(f"studio3 ssh failed ({proc.returncode}): {err}")
    res = json.loads(proc.stdout.decode("utf-8"))
    if not res.get("ok") or not res.get("audioBase64"):
        raise RuntimeError(f"studio3 tts error: {res.get('error', 'no audio')}")
    return base64.b64decode(res["audioBase64"])


def _encode_wavs_to_mp3(wav_blobs: list[bytes]) -> tuple[bytes, str]:
    """Join one or more WAV chunks, apply gentle trim + broadcast loudnorm, and encode 128k MP3."""
    with tempfile.TemporaryDirectory(prefix="reader-tts-") as tmp:
        in_paths = []
        for idx, blob in enumerate(wav_blobs):
            p = os.path.join(tmp, f"part_{idx:03d}.wav")
            Path(p).write_bytes(blob)
            in_paths.append(p)

        out_mp3 = os.path.join(tmp, "out.mp3")
        af = (
            "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.03,"
            "areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.04,areverse,"
            "loudnorm=I=-16:TP=-1.5:LRA=9"
        )
        if len(in_paths) == 1:
            cmd = [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-threads", "2",
                "-i", in_paths[0],
                "-af", af,
                "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "128k",
                out_mp3,
            ]
        else:
            # Join with 140ms natural breath pause between sub-parts
            gap_wav = os.path.join(tmp, "gap.wav")
            subprocess.run(
                [
                    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-t", "0.14", "-i", "anullsrc=r=24000:cl=mono",
                    "-c:a", "pcm_s16le", gap_wav,
                ],
                check=True,
                timeout=10,
            )
            concat_txt = os.path.join(tmp, "concat.txt")
            lines = []
            for idx, p in enumerate(in_paths):
                lines.append(f"file '{p}'")
                if idx < len(in_paths) - 1:
                    lines.append(f"file '{gap_wav}'")
            Path(concat_txt).write_text("\n".join(lines), encoding="utf-8")
            cmd = [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-threads", "2",
                "-f", "concat", "-safe", "0", "-i", concat_txt,
                "-af", af,
                "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "128k",
                out_mp3,
            ]
        try:
            subprocess.run(cmd, check=True, timeout=25)
            return Path(out_mp3).read_bytes(), "audio/mpeg"
        except Exception as err:  # noqa: BLE001
            print(f"warn: ffmpeg mp3 encode fallback to raw wav: {err}", file=sys.stderr)
            return wav_blobs[0], "audio/wav"


def synthesize_studio3_chatterbox(text: str, member: dict, probe: dict) -> tuple[bytes, str]:
    pieces = _split_for_chatterbox(text)
    if not pieces:
        raise RuntimeError("empty text after normalization")
    wav_blobs = [
        _call_studio3_tts_once(
            piece,
            member.get("chatterboxId", ""),
            probe.get("voices") or [],
            member.get("localVoiceAnchorPath", ""),
        )
        for piece in pieces
    ]
    return _encode_wavs_to_mp3(wav_blobs)


# ── Bounded LRU audio & avatar cache ─────────────────────────────────────────
def _audio_cache_dir() -> Path:
    d = Path(CACHE_DIR) / "audio"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _avatar_cache_dir() -> Path:
    d = Path(CACHE_DIR) / "avatars"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _audio_cache_key(speaker: str, engine_bucket: str, lang: str, text: str) -> str:
    raw = f"v1|{speaker}|{engine_bucket}|{lang}|{text}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def audio_cache_get(key: str) -> tuple[bytes, str] | None:
    try:
        base = _audio_cache_dir()
        for ext, mime in ((".mp3", "audio/mpeg"), (".wav", "audio/wav")):
            p = base / f"{key}{ext}"
            if p.is_file():
                try:
                    os.utime(p, None)
                except OSError:
                    pass
                return p.read_bytes(), mime
    except OSError:
        pass
    return None


def audio_cache_put(key: str, data: bytes, mimetype: str) -> None:
    ext = ".mp3" if mimetype == "audio/mpeg" else ".wav"
    try:
        base = _audio_cache_dir()
        target = base / f"{key}{ext}"
        tmp = base / f".{key}.{os.getpid()}.{threading.get_ident()}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, target)
        # Lightweight LRU pruning
        with _cache_lock:
            entries = []
            total = 0
            for item in base.iterdir():
                if not item.is_file() or item.name.startswith("."):
                    continue
                try:
                    st = item.stat()
                    total += st.st_size
                    entries.append((st.st_mtime, st.st_size, item))
                except OSError:
                    pass
            if total > MAX_AUDIO_CACHE_BYTES:
                entries.sort(key=lambda e: e[0])
                for _, sz, item in entries:
                    if total <= int(MAX_AUDIO_CACHE_BYTES * 0.8):
                        break
                    try:
                        item.unlink()
                        total -= sz
                    except OSError:
                        pass
    except OSError:
        pass


def get_avatar_bytes(member: dict) -> tuple[bytes, str] | None:
    src_str = member.get("localAvatarPath", "")
    if not src_str or not os.path.isfile(src_str):
        return None
    src = Path(src_str)
    try:
        st = src.stat()
        cache_tag = hashlib.sha1(f"{src_str}|{st.st_mtime_ns}|{st.st_size}".encode("utf-8")).hexdigest()[:12]
        cached = _avatar_cache_dir() / f"{member['handle']}-{cache_tag}.webp"
        if cached.is_file():
            return cached.read_bytes(), "image/webp"
        tmp_out = cached.with_suffix(f".{os.getpid()}.tmp.webp")
        proc = subprocess.run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(src),
                "-vf", "scale=128:128:force_original_aspect_ratio=increase,crop=128:128",
                "-c:v", "libwebp", "-quality", "84",
                str(tmp_out),
            ],
            capture_output=True,
            timeout=10,
            check=False,
        )
        if proc.returncode == 0 and tmp_out.is_file() and tmp_out.stat().st_size > 100:
            os.replace(tmp_out, cached)
            return cached.read_bytes(), "image/webp"
        try:
            tmp_out.unlink(missing_ok=True)
        except OSError:
            pass
    except Exception:  # noqa: BLE001
        pass

    mime = mimetypes.guess_type(str(src))[0] or "image/webp"
    return src.read_bytes(), mime


# ── OpenAI & Magpie backends ─────────────────────────────────────────────────
def synthesize_openai(
    text: str,
    voice: str | None = None,
    instructions: str | None = None,
) -> bytes:
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/speech",
        method="POST",
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        data=json.dumps(
            {
                "model": OPENAI_TTS_MODEL,
                "voice": voice or OPENAI_TTS_VOICE,
                "input": text,
                "instructions": instructions or "Speak naturally, in the language of the text.",
            }
        ).encode(),
    )
    with urllib.request.urlopen(req, timeout=35) as res:
        return res.read()


def authorized() -> bool:
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return False
    return hmac.compare_digest(header[7:], READER_TTS_KEY)


def to_wav(pcm: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(SAMPLE_RATE_HZ)
        f.writeframes(pcm)
    return buf.getvalue()


def _make_audio_response(audio: bytes, mimetype: str, headers: dict[str, str] | None = None):
    resp = app.response_class(audio, mimetype=mimetype)
    if headers and hasattr(resp, "headers"):
        for k, v in headers.items():
            resp.headers[k] = v
    return resp


# ── HTTP Routes ──────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    s3 = probe_studio3_voice()
    cast = load_slopcore_cast()
    return jsonify(
        ok=True,
        service="reader-tts",
        uptime_ms=int((time.time() - started_at) * 1000),
        synth_count=synth_count,
        default_voice=DEFAULT_VOICE,
        norwegian_backend=OPENAI_TTS_MODEL if OPENAI_API_KEY else None,
        studio3_live=s3["live"],
        slopcore_cast_count=len(cast),
    )


@app.get("/voices")
def list_voices():
    if not authorized():
        return jsonify(error="unauthorized"), 401
    s3 = probe_studio3_voice()
    voices = []
    for m in load_slopcore_cast():
        can_clone = bool(s3["live"] and m["hasVoiceAnchor"])
        voices.append(
            {
                "id": m["id"],
                "handle": m["handle"],
                "name": m["name"],
                "firstName": m["firstName"],
                "tagline": m["tagline"],
                "accentColor": m["accentColor"],
                "hasAvatar": m["hasAvatar"],
                "kind": "slopcore",
                "engine": "chatterbox" if can_clone else "cloud",
            }
        )
    voices.append(
        {
            "id": "default",
            "handle": "default",
            "name": "Standard",
            "firstName": "Aria",
            "tagline": "Fast default reader · Magpie & OpenAI",
            "accentColor": "#d4f851",
            "hasAvatar": False,
            "kind": "default",
            "engine": "magpie",
        }
    )
    return jsonify(studio3Live=s3["live"], voices=voices)


@app.get("/voices/<handle>/avatar")
def voice_avatar(handle: str):
    if not authorized():
        return jsonify(error="unauthorized"), 401
    if not re.fullmatch(r"[a-zA-Z0-9._-]{1,40}", handle or ""):
        return jsonify(error="invalid handle"), 400
    member = resolve_slopcore_speaker(handle)
    if not member:
        return jsonify(error="voice not found"), 404
    result = get_avatar_bytes(member)
    if not result:
        return jsonify(error="avatar not found"), 404
    data, mime = result
    return _make_audio_response(data, mime, {"Cache-Control": "private, max-age=86400"})


@app.post("/synthesize")
def synthesize():
    global synth_count
    if not authorized():
        return jsonify(error="unauthorized"), 401
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    text = body.get("text")
    # A non-string text (a number, a list) is a bad request, not a crash.
    if not isinstance(text, str) or not text.strip():
        return jsonify(error="text is required"), 400
    text = text.strip()
    if len(text) > MAX_CHARS:
        return jsonify(error=f"text exceeds {MAX_CHARS} chars"), 413

    speaker_param = body.get("speaker")
    if speaker_param is not None and not isinstance(speaker_param, str):
        return jsonify(error="speaker must be a string"), 400

    voice_param = body.get("voice")
    language = body.get("language_code")
    if language is not None and not isinstance(language, str):
        language = None

    member = resolve_slopcore_speaker(speaker_param) or (
        resolve_slopcore_speaker(voice_param) if isinstance(voice_param, str) else None
    )
    if speaker_param and speaker_param.strip().lower() not in ("", "default") and member is None:
        return jsonify(error="unknown speaker"), 404

    t0 = time.time()
    cache_status = "bypass"
    try:
        if member is not None:
            is_scandi = wants_openai(text, language)
            s3 = probe_studio3_voice() if not is_scandi else {"live": False, "voices": []}
            want_chatterbox = bool(not is_scandi and s3["live"] and member["hasVoiceAnchor"])
            engine_bucket = "chatterbox" if want_chatterbox else "openai-persona"
            cache_key = _audio_cache_key(member["handle"], engine_bucket, "no" if is_scandi else "en", text)
            cached = audio_cache_get(cache_key)
            if cached is not None:
                audio, mimetype = cached
                backend = f"cache:{engine_bucket}/{member['handle']}"
                engine_header = "studio3-chatterbox-turbo" if want_chatterbox else "openai-persona"
                cache_status = "hit"
            else:
                cache_status = "miss"
                audio = b""
                mimetype = "audio/mpeg"
                engine_header = ""
                if want_chatterbox:
                    try:
                        audio, mimetype = synthesize_studio3_chatterbox(text, member, s3)
                        backend = f"studio3-chatterbox/{member['handle']}"
                        engine_header = "studio3-chatterbox-turbo"
                        audio_cache_put(cache_key, audio, mimetype)
                    except Exception as cb_err:  # noqa: BLE001
                        print(f"warn: studio3 chatterbox failed for {member['handle']} ({cb_err}); falling back", file=sys.stderr)
                        # Invalidate studio3 probe cache briefly so subsequent chunks don't stall on dead tunnel
                        with _studio3_lock:
                            _studio3_probe_cache["checked_at"] = 0.0
                if not audio:
                    if OPENAI_API_KEY:
                        persona = member["voiceSignature"] or f"Warm expressive voice of {member['name']}"
                        instructions = (
                            f"Read this article passage aloud naturally in the language of the text. "
                            f"Voice character: {persona} "
                            f"Keep clear, calm, engaging narration pacing — never add commentary or introduce yourself."
                        )
                        audio = synthesize_openai(text, voice=member["openaiVoice"], instructions=instructions)
                        mimetype = "audio/mpeg"
                        backend = f"openai-persona/{member['handle']}:{member['openaiVoice']}"
                        engine_header = "openai-persona" if is_scandi else "openai-fallback"
                        fb_key = _audio_cache_key(member["handle"], "openai-persona", "no" if is_scandi else "en", text)
                        audio_cache_put(fb_key, audio, mimetype)
                    else:
                        resp = _synthesize(text, DEFAULT_VOICE, language or DEFAULT_LANGUAGE)
                        audio, mimetype = to_wav(resp.audio), "audio/wav"
                        backend = f"magpie-fallback/{member['handle']}"
                        engine_header = "magpie"
            speaker_header = member["handle"]
        else:
            voice = voice_param or DEFAULT_VOICE
            if OPENAI_API_KEY and wants_openai(text, language):
                backend = f"openai/{OPENAI_TTS_MODEL}"
                audio, mimetype = synthesize_openai(text), "audio/mpeg"
                engine_header = "openai"
            else:
                backend = "magpie"
                resp = _synthesize(text, voice, language or DEFAULT_LANGUAGE)
                audio, mimetype = to_wav(resp.audio), "audio/wav"
                engine_header = "magpie"
            speaker_header = "default"
    except Exception as err:  # noqa: BLE001 — surface every upstream failure as 502
        print(f"synthesize failed: {err}", file=sys.stderr)
        return jsonify(error="synthesis failed"), 502

    synth_count += 1
    print(
        f"synthesized {len(text)} chars -> {len(audio)} bytes "
        f"in {time.time() - t0:.2f}s (backend={backend}, cache={cache_status})"
    )
    return _make_audio_response(
        audio,
        mimetype,
        {
            "X-TTS-Engine": engine_header,
            "X-TTS-Speaker": speaker_header,
            "X-TTS-Cache": cache_status,
        },
    )


def _synthesize(text: str, voice: str, language: str):
    # One retry on a fresh channel: NVCF idles out long-lived gRPC channels.
    try:
        return get_service().synthesize(
            text=text,
            voice_name=voice,
            language_code=language,
            encoding=riva.client.AudioEncoding.LINEAR_PCM,
            sample_rate_hz=SAMPLE_RATE_HZ,
        )
    except Exception:
        return get_service(fresh=True).synthesize(
            text=text,
            voice_name=voice,
            language_code=language,
            encoding=riva.client.AudioEncoding.LINEAR_PCM,
            sample_rate_hz=SAMPLE_RATE_HZ,
        )


if __name__ == "__main__":
    print(f"reader-tts listening on 127.0.0.1:{PORT} (voice={DEFAULT_VOICE})")
    app.run(host="127.0.0.1", port=PORT, threaded=True)
