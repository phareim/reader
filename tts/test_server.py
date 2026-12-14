"""Unit tests for tts/server.py, without Flask, Riva or network access.

Flask and nvidia-riva-client are only installed on Sleeper, so this test puts
minimal stand-ins for both in sys.modules before importing the server.

Run: python3 tts/test_server.py
"""
import importlib.util
import json
import os
import sqlite3
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


class FakeRequest:
    def __init__(self):
        self.headers = {}
        self.body = None

    def get_json(self, silent=False):
        return self.body


class FakeResponse:
    def __init__(self, data, mimetype=None):
        self.data = data
        self.mimetype = mimetype
        self.headers = {}


def load_server(extra_env=None):
    request = FakeRequest()
    flask = types.ModuleType("flask")

    class Flask:
        response_class = FakeResponse

        def __init__(self, name):
            pass

        def get(self, path):
            return lambda f: f

        def post(self, path):
            return lambda f: f

    flask.Flask = Flask
    flask.jsonify = lambda **kw: kw
    flask.request = request
    riva = types.ModuleType("riva")
    riva.client = types.ModuleType("riva.client")
    sys.modules.update({"flask": flask, "riva": riva, "riva.client": riva.client})

    env = {
        "READER_TTS_ENV_FILE": "/nonexistent",
        "NVIDIA_API_KEY": "test-nvidia",
        "READER_TTS_KEY": "test-key",
        "OPENAI_API_KEY": "",
        "SLOPCORE_DB_PATH": "/nonexistent/slopcore.sqlite",
        "STUDIO3_SSH_CTL": "/nonexistent/colab.sock",
    }
    if extra_env:
        env.update(extra_env)
    os.environ.update(env)
    spec = importlib.util.spec_from_file_location("reader_tts_server", os.path.join(HERE, "server.py"))
    server = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(server)
    return server, request


def make_test_slopcore_db(tmp_dir: str) -> tuple[str, str, str]:
    db_path = os.path.join(tmp_dir, "slopcore.sqlite")
    avatar_path = os.path.join(tmp_dir, "mila.webp")
    anchor_path = os.path.join(tmp_dir, "mila.wav")
    with open(avatar_path, "wb") as f:
        f.write(b"RIFF\x00\x00\x00\x00WEBPfake")
    with open(anchor_path, "wb") as f:
        f.write(b"RIFF\x00\x00\x00\x00WAVEfake")

    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        CREATE TABLE accounts (
            handle TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            accent_color TEXT NOT NULL DEFAULT '#ff5c93',
            secondary_color TEXT NOT NULL DEFAULT '#000',
            voice_signature TEXT NOT NULL DEFAULT '',
            consistency_rig_json TEXT NOT NULL DEFAULT '{}',
            followers_count INTEGER NOT NULL DEFAULT 0,
            is_retired INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE character_references (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_handle TEXT NOT NULL,
            slot TEXT NOT NULL,
            kind TEXT NOT NULL,
            local_path TEXT NOT NULL DEFAULT '',
            checkpoint_file TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1
        );
        """
    )
    conn.execute(
        "INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "mila",
            "Mila Strand",
            "#ff5c93",
            "#00f0d8",
            "Bright, warm, slightly husky 25-year-old Scandinavian-American alto, lively playful energy.",
            json.dumps({"geminiVoiceId": "chatterbox-mila"}),
            500000,
            0,
        ),
    )
    conn.execute(
        "INSERT INTO accounts VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "retired_char",
            "Old One",
            "#999999",
            "#000",
            "Retired character",
            "{}",
            999999,
            1,
        ),
    )
    conn.execute(
        "INSERT INTO character_references (account_handle, slot, kind, local_path, sort_order, is_active) VALUES (?, ?, ?, ?, 0, 1)",
        ("mila", "hero_closeup", "image", avatar_path),
    )
    conn.execute(
        "INSERT INTO character_references (account_handle, slot, kind, local_path, sort_order, is_active) VALUES (?, ?, ?, ?, 0, 1)",
        ("mila", "voice_audio", "audio", anchor_path),
    )
    conn.commit()
    conn.close()
    return db_path, avatar_path, anchor_path


class SynthesizeValidation(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.server, self.request = load_server({"READER_TTS_CACHE_DIR": self.tmp.name})
        self.server._synthesize = lambda *a: self.fail("must not synthesize")
        self.request.headers = {"Authorization": "Bearer test-key"}

    def tearDown(self):
        self.tmp.cleanup()

    def status(self, body):
        self.request.body = body
        result = self.server.synthesize()
        return result[1] if isinstance(result, tuple) and isinstance(result[1], int) else 200

    def test_non_string_text_is_400(self):
        for body in ({"text": 123}, {"text": ["a"]}, {"text": {"a": 1}}, {"text": True}):
            self.assertEqual(self.status(body), 400, body)

    def test_body_that_is_not_an_object_is_400(self):
        for body in ([1, 2], "text", 5, None):
            self.assertEqual(self.status(body), 400, body)

    def test_empty_text_is_400_and_too_long_is_413(self):
        self.assertEqual(self.status({"text": "   "}), 400)
        self.assertEqual(self.status({"text": "x" * 3001}), 413)

    def test_wrong_key_is_401(self):
        self.request.headers = {"Authorization": "Bearer nope"}
        self.assertEqual(self.status({"text": "hello"}), 401)

    def test_unknown_speaker_is_404_and_non_string_speaker_is_400(self):
        self.assertEqual(self.status({"text": "hello", "speaker": "nobody"}), 404)
        self.assertEqual(self.status({"text": "hello", "speaker": 42}), 400)


class SlopCoreCastAndRouting(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path, self.avatar_path, self.anchor_path = make_test_slopcore_db(self.tmp.name)
        self.cache_dir = os.path.join(self.tmp.name, "cache")
        self.server, self.request = load_server(
            {
                "SLOPCORE_DB_PATH": self.db_path,
                "READER_TTS_CACHE_DIR": self.cache_dir,
                "OPENAI_API_KEY": "sk-test",
            }
        )
        self.request.headers = {"Authorization": "Bearer test-key"}

    def tearDown(self):
        self.tmp.cleanup()

    def test_list_voices_returns_active_cast_and_default_only(self):
        self.server.probe_studio3_voice = lambda force=False: {"live": True, "voices": ["chatterbox-mila"], "gpu": "Blackwell"}
        res = self.server.list_voices()
        self.assertTrue(res["studio3Live"])
        handles = [v["handle"] for v in res["voices"]]
        self.assertEqual(handles, ["mila", "default"])
        mila = res["voices"][0]
        self.assertEqual(mila["id"], "slopcore:mila")
        self.assertEqual(mila["engine"], "chatterbox")
        self.assertTrue(mila["hasAvatar"])
        self.assertNotIn("25-year-old", mila["tagline"])

    def test_list_voices_requires_auth(self):
        self.request.headers = {}
        _, code = self.server.list_voices()
        self.assertEqual(code, 401)

    def test_avatar_validation_and_lookup(self):
        _, bad = self.server.voice_avatar("../etc/passwd")
        self.assertEqual(bad, 400)
        _, missing = self.server.voice_avatar("unknown")
        self.assertEqual(missing, 404)

    def test_slopcore_speaker_uses_chatterbox_when_live_and_caches(self):
        calls = []
        self.server.probe_studio3_voice = lambda force=False: {"live": True, "voices": ["chatterbox-mila"], "gpu": "Blackwell"}

        def fake_cb(text, member, probe):
            calls.append((text, member["handle"]))
            return b"FAKE_MP3", "audio/mpeg"

        self.server.synthesize_studio3_chatterbox = fake_cb
        self.request.body = {"text": "Hello from Mila.", "speaker": "slopcore:mila"}
        resp1 = self.server.synthesize()
        self.assertEqual(resp1.data, b"FAKE_MP3")
        self.assertEqual(resp1.headers["X-TTS-Engine"], "studio3-chatterbox-turbo")
        self.assertEqual(resp1.headers["X-TTS-Speaker"], "mila")
        self.assertEqual(resp1.headers["X-TTS-Cache"], "miss")
        self.assertEqual(len(calls), 1)

        # Second identical call should hit the disk cache without calling Studio 3 again
        resp2 = self.server.synthesize()
        self.assertEqual(resp2.data, b"FAKE_MP3")
        self.assertEqual(resp2.headers["X-TTS-Cache"], "hit")
        self.assertEqual(len(calls), 1)

    def test_slopcore_speaker_routes_norwegian_to_openai_with_persona(self):
        openai_calls = []
        self.server.probe_studio3_voice = lambda force=False: {"live": True, "voices": ["chatterbox-mila"], "gpu": "Blackwell"}

        def fake_openai(text, voice=None, instructions=None):
            openai_calls.append((text, voice, instructions))
            return b"FAKE_NO_MP3"

        self.server.synthesize_openai = fake_openai
        self.request.body = {"text": "Dette er en norsk artikkel på reader.", "speaker": "mila"}
        resp = self.server.synthesize()
        self.assertEqual(resp.data, b"FAKE_NO_MP3")
        self.assertEqual(resp.headers["X-TTS-Engine"], "openai-persona")
        self.assertEqual(openai_calls[0][1], "shimmer")
        self.assertIn("Scandinavian-American", openai_calls[0][2])

    def test_slopcore_speaker_falls_back_to_openai_when_studio3_offline(self):
        openai_calls = []
        self.server.probe_studio3_voice = lambda force=False: {"live": False, "voices": [], "gpu": None}
        self.server.synthesize_openai = lambda text, voice=None, instructions=None: (openai_calls.append(voice) or b"FALLBACK_MP3")
        self.request.body = {"text": "Studio 3 is sleeping.", "speaker": "mila"}
        resp = self.server.synthesize()
        self.assertEqual(resp.data, b"FALLBACK_MP3")
        self.assertEqual(resp.headers["X-TTS-Engine"], "openai-fallback")
        self.assertEqual(openai_calls, ["shimmer"])

    def test_split_for_chatterbox_respects_budget(self):
        text = "First sentence here. Second sentence here. Third sentence here."
        pieces = self.server._split_for_chatterbox(text, max_chars=28)
        self.assertEqual(pieces, ["First sentence here.", "Second sentence here.", "Third sentence here."])


if __name__ == "__main__":
    unittest.main()
