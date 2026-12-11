"""Regression tests for docker/piper/server.py disconnect, model allowlist, and health checks."""

import contextlib
import importlib
import io
import json
import socket
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path


def _load_server_module_with_stub(models_dir: Path, synthesis_delay_sec: float = 0.25):
    """Imports server.py using an in-memory piper_tts stub so tests need no .onnx binaries."""
    fake_piper = types.ModuleType("piper_tts")
    fake_piper_config = types.ModuleType("piper_tts.config")

    class _FakeSynthesisConfig:
        def __init__(
            self,
            speaker_id=None,
            length_scale=1.0,
            noise_scale=0.667,
            noise_w_scale=0.8,
        ):
            self.speaker_id = speaker_id
            self.length_scale = length_scale
            self.noise_scale = noise_scale
            self.noise_w_scale = noise_w_scale

    load_calls: dict[str, int] = {}
    load_lock = threading.Lock()

    class _FakePiperVoice:
        def synthesize_wav(self, text, wav_file, syn_config=None):
            if synthesis_delay_sec > 0:
                time.sleep(synthesis_delay_sec)
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22050)
            wav_file.writeframes(b"\x00\x00" * 2205)

        @classmethod
        def load(cls, model_path):
            time.sleep(0.1)
            key = Path(model_path).stem
            with load_lock:
                load_calls[key] = load_calls.get(key, 0) + 1
            return cls()

    fake_piper.PiperVoice = _FakePiperVoice
    fake_piper_config.SynthesisConfig = _FakeSynthesisConfig

    sys.modules["piper_tts"] = fake_piper
    sys.modules["piper_tts.config"] = fake_piper_config
    sys.modules.pop("server", None)

    server_mod = importlib.import_module("server")
    server_mod.MODELS_DIR = models_dir
    for model_id in server_mod.ALLOWED_MODELS:
        (models_dir / f"{model_id}.onnx").write_bytes(b"stub-onnx")
        (models_dir / f"{model_id}.onnx.json").write_text("{}", encoding="utf-8")
    server_mod._VOICE_CACHE["en_US-ljspeech-medium"] = _FakePiperVoice()
    server_mod._stub_load_calls = load_calls
    return server_mod


class PiperServerTests(unittest.TestCase):
    def test_disconnect_allowlist_and_health_recovery(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            models_dir = Path(tmp_dir)
            server_mod = _load_server_module_with_stub(
                models_dir=models_dir, synthesis_delay_sec=0.3
            )
            stderr_capture = io.StringIO()

            server = ThreadingHTTPServer(("127.0.0.1", 0), server_mod.PiperHandler)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            direct_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

            try:
                with contextlib.redirect_stderr(stderr_capture):
                    # 1. Disconnected client mid-synthesis triggers zero tracebacks
                    body = json.dumps(
                        {"text": "Disconnect test", "model": "en_US-ljspeech-medium"}
                    ).encode("utf-8")
                    raw_req = (
                        f"POST /synthesize HTTP/1.1\r\n"
                        f"Host: 127.0.0.1:{port}\r\n"
                        f"Content-Type: application/json\r\n"
                        f"Content-Length: {len(body)}\r\n"
                        f"Connection: close\r\n\r\n"
                    ).encode("ascii") + body

                    sock = socket.create_connection(("127.0.0.1", port), timeout=5)
                    sock.sendall(raw_req)
                    time.sleep(0.05)
                    sock.close()
                    time.sleep(0.45)

                    # 2. Rejected legacy models return HTTP 400 from server.py (never proxy)
                    for retired in ("en_US-bryce-medium", "en_US-john-medium"):
                        bad_req = urllib.request.Request(
                            f"http://127.0.0.1:{port}/synthesize",
                            data=json.dumps({"text": "Test", "model": retired}).encode(
                                "utf-8"
                            ),
                            headers={"Content-Type": "application/json"},
                            method="POST",
                        )
                        with self.assertRaises(urllib.error.HTTPError) as ctx:
                            direct_opener.open(bad_req, timeout=5)
                        self.assertEqual(ctx.exception.code, 400)

                    # 3. Healthy /health and subsequent /synthesize succeed
                    with direct_opener.open(
                        f"http://127.0.0.1:{port}/health", timeout=5
                    ) as health_resp:
                        self.assertEqual(health_resp.status, 200)
                        self.assertEqual(
                            json.loads(health_resp.read().decode("utf-8")),
                            {"ok": True, "provider": "piper"},
                        )

                    synth_req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/synthesize",
                        data=body,
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with direct_opener.open(synth_req, timeout=5) as synth_resp:
                        self.assertEqual(synth_resp.status, 200)
                        wav_bytes = synth_resp.read()
                        self.assertTrue(wav_bytes.startswith(b"RIFF"))
                        self.assertEqual(wav_bytes[8:12], b"WAVE")

                    # 4. Missing model triggers unhealthy 503 then recovers when restored
                    missing_file = models_dir / "en_US-mike-medium.onnx"
                    missing_file.unlink()
                    with self.assertRaises(urllib.error.HTTPError) as h_ctx:
                        direct_opener.open(
                            f"http://127.0.0.1:{port}/health", timeout=5
                        )
                    self.assertEqual(h_ctx.exception.code, 503)

                    missing_file.write_bytes(b"stub-onnx")
                    with direct_opener.open(
                        f"http://127.0.0.1:{port}/health", timeout=5
                    ) as recovered_resp:
                        self.assertEqual(recovered_resp.status, 200)

                captured_err = stderr_capture.getvalue()
                self.assertNotIn("Traceback", captured_err)
                self.assertNotIn("BrokenPipeError", captured_err)
                self.assertNotIn("ConnectionResetError", captured_err)
                self.assertNotIn("ConnectionAbortedError", captured_err)

                # 5. Reject non-object JSON, malformed JSON, oversized payloads, and bad prosody fields with 400
                invalid_payloads = [
                    b"[]",
                    b'"just a string"',
                    b"123",
                    b"null",
                    b"{not-valid-json",
                    json.dumps({"text": 123, "model": "en_US-ljspeech-medium"}).encode(),
                    json.dumps({"text": "x" * 4001, "model": "en_US-ljspeech-medium"}).encode(),
                    json.dumps({"text": "ok", "model": "en_US-ljspeech-medium", "length_scale": True}).encode(),
                    json.dumps({"text": "ok", "model": "en_US-ljspeech-medium", "length_scale": 0.1}).encode(),
                    json.dumps({"text": "ok", "model": "en_US-ljspeech-medium", "noise_scale": 9.5}).encode(),
                    json.dumps({"text": "ok", "model": "en_US-ljspeech-medium", "speaker_id": True}).encode(),
                    json.dumps({"text": "ok", "model": "en_US-ljspeech-medium", "speaker_id": -1}).encode(),
                    b"{" + b" " * 17000 + b"}",
                ]
                for bad_body in invalid_payloads:
                    bad_req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/synthesize",
                        data=bad_body,
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        direct_opener.open(bad_req, timeout=5)
                    self.assertEqual(ctx.exception.code, 400)

                # 6. Concurrent cold model load initializes PiperVoice.load() once under per-model lock
                cold_model = "en_US-mike-medium"
                cold_body = json.dumps({"text": "Cold lock test", "model": cold_model}).encode("utf-8")
                results = []
                def _call_cold():
                    r_req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/synthesize",
                        data=cold_body,
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with direct_opener.open(r_req, timeout=5) as resp:
                        results.append(resp.status)

                threads = [threading.Thread(target=_call_cold) for _ in range(5)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=5)
                self.assertEqual(results, [200] * 5)
                self.assertEqual(server_mod._stub_load_calls.get(cold_model), 1)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
