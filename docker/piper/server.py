"""Lightweight CPU-only HTTP sidecar for Piper TTS synthesis."""

import io
import json
import math
import os
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from piper_tts import PiperVoice
from piper_tts.config import SynthesisConfig

MODELS_DIR = Path(os.environ.get("PIPER_MODELS_DIR", "/models"))
PORT = int(os.environ.get("PIPER_PORT", "5050"))
MAX_REQUEST_BODY_BYTES = 16384
MAX_TEXT_CHARACTERS = 4000
ALLOWED_MODELS = {
    "en_US-ljspeech-medium",
    "en_US-mike-medium",
    "en_US-norman-medium",
    "en_US-kristin-medium",
    "en_US-joe-medium",
    "en_US-kathleen-medium",
}

_VOICE_CACHE: dict[str, PiperVoice] = {}
_CACHE_GUARD = threading.Lock()
_MODEL_LOCKS: dict[str, threading.Lock] = {}


def _get_model_lock(model_id: str) -> threading.Lock:
    with _CACHE_GUARD:
        lock = _MODEL_LOCKS.get(model_id)
        if lock is None:
            lock = threading.Lock()
            _MODEL_LOCKS[model_id] = lock
        return lock


def load_voice(model_id: str) -> PiperVoice:
    if model_id not in ALLOWED_MODELS:
        raise ValueError(f"Unsupported model: {model_id}")
    cached = _VOICE_CACHE.get(model_id)
    if cached is not None:
        return cached
    model_lock = _get_model_lock(model_id)
    with model_lock:
        cached = _VOICE_CACHE.get(model_id)
        if cached is not None:
            return cached
        model_path = MODELS_DIR / f"{model_id}.onnx"
        if not model_path.exists():
            raise FileNotFoundError(f"Model file missing: {model_id}")
        loaded = PiperVoice.load(str(model_path))
        _VOICE_CACHE[model_id] = loaded
        return loaded


def _parse_bounded_float(
    payload: dict, key: str, default: float, min_val: float, max_val: float
) -> float:
    raw = payload.get(key, default)
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ValueError(f"Invalid numeric field: {key}")
    val = float(raw)
    if not math.isfinite(val) or val < min_val or val > max_val:
        raise ValueError(f"Out-of-range field: {key}")
    return val


def _parse_optional_speaker_id(payload: dict) -> int | None:
    if "speaker_id" not in payload or payload["speaker_id"] is None:
        return None
    raw = payload["speaker_id"]
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("Invalid speaker_id")
    if raw < 0 or raw > 1000:
        raise ValueError("Out-of-range speaker_id")
    return raw


def are_models_ready() -> bool:
    return all(
        (MODELS_DIR / f"{model_id}.onnx").is_file()
        and (MODELS_DIR / f"{model_id}.onnx.json").is_file()
        for model_id in ALLOWED_MODELS
    )


DISCONNECT_ERRORS = (
    BrokenPipeError,
    ConnectionResetError,
    ConnectionAbortedError,
)


class PiperHandler(BaseHTTPRequestHandler):
    def _send_status_only(self, status: int) -> None:
        try:
            self.send_response(status)
            self.end_headers()
        except DISCONNECT_ERRORS:
            self.close_connection = True

    def _send_bytes(
        self, status: int, content_type: str, body: bytes
    ) -> bool:
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return True
        except DISCONNECT_ERRORS:
            # Client aborted or timed out before reading the full response.
            self.close_connection = True
            return False

    def finish(self) -> None:
        try:
            super().finish()
        except DISCONNECT_ERRORS:
            self.close_connection = True

    def do_GET(self) -> None:
        if self.path == "/health":
            if not are_models_ready():
                payload = json.dumps({"ok": False, "provider": "piper"}).encode()
                self._send_bytes(503, "application/json", payload)
                return
            payload = json.dumps({"ok": True, "provider": "piper"}).encode()
            self._send_bytes(200, "application/json", payload)
            return
        self._send_status_only(404)

    def do_POST(self) -> None:
        if self.path != "/synthesize":
            self._send_status_only(404)
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_REQUEST_BODY_BYTES:
                self._send_status_only(400)
                return
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                self._send_status_only(400)
                return

            raw_text = payload.get("text")
            raw_model = payload.get("model")
            if not isinstance(raw_text, str) or not isinstance(raw_model, str):
                self._send_status_only(400)
                return

            text = raw_text.strip()
            model_id = raw_model.strip()
            if (
                not text
                or len(text) > MAX_TEXT_CHARACTERS
                or model_id not in ALLOWED_MODELS
            ):
                self._send_status_only(400)
                return

            speaker_id = _parse_optional_speaker_id(payload)
            length_scale = _parse_bounded_float(
                payload, "length_scale", 1.0, 0.25, 4.0
            )
            noise_scale = _parse_bounded_float(
                payload, "noise_scale", 0.667, 0.0, 2.0
            )
            noise_w_scale = _parse_bounded_float(
                payload, "noise_w_scale", 0.8, 0.0, 2.0
            )

            voice = load_voice(model_id)
            syn_config = SynthesisConfig(
                speaker_id=speaker_id,
                length_scale=length_scale,
                noise_scale=noise_scale,
                noise_w_scale=noise_w_scale,
            )

            buf = io.BytesIO()
            with wave.open(buf, "wb") as wav_file:
                voice.synthesize_wav(text, wav_file, syn_config=syn_config)

            self._send_bytes(200, "audio/wav", buf.getvalue())
        except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
            self._send_status_only(400)
        except DISCONNECT_ERRORS:
            self.close_connection = True
        except FileNotFoundError:
            self._send_status_only(503)
        except Exception:
            self._send_status_only(500)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("0.0.0.0", PORT), PiperHandler)
    print(f"Piper CPU sidecar listening on 0.0.0.0:{PORT}")
    server.serve_forever()
