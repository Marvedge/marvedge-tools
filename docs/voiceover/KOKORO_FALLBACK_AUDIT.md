# Kokoro-82M Fallback Audit (Piper Permissive Alternative Assessment)

> **Audit Scope:** Investigation and documentation only. No Kokoro packages have been installed into the sidecar and no runtime migration was performed (`VOICEOVER_PROVIDER` remains `piper`). All metadata below was verified against live GitHub manifests (`hexgrad/kokoro`, `hexgrad/misaki`, `thewh1teagle/kokoro-onnx`), PyPI JSON APIs, and `PeterReid/graphemes_to_phonemes_en_us` on `2026-12-07`.

---

## 1. Verified Package Facts

### 1.1 Engine, Wrapper & G2P Release Comparison (PyPI vs. Upstream `main`)

- **Model weights (`hexgrad/Kokoro-82M`, `onnx-community/Kokoro-82M-v1.0-ONNX`)**: Licensed under **`Apache-2.0`**. ONNX bundle sizes: `82.05 MB` (`q8f16`), `88.08 MB` (`quantized`), or `310.45 MB` (`FP32`), plus `~28 MB` `voices-v1.0.bin`; native output rate is **`24,000 Hz`** (matching Marvedge's WAV specification without resampling).
- **PyPI `kokoro==0.9.4` (`Apache-2.0`)**: Requires `huggingface_hub`, `loguru`, `misaki[en]>=0.9.4`, `numpy`, `torch`, and `transformers`.
- **PyPI `misaki==0.9.4` vs. upstream `hexgrad/misaki` `main`**:
  - **PyPI `misaki==0.9.4` (`Apache-2.0`)**: Base `requires_dist` declares only **`addict`** and **`regex`**. Its `[en]` extra declares **`espeakng-loader`**, **`num2words`**, **`phonemizer-fork`**, **`spacy`**, and **`spacy-curated-transformers`** (it does *not* declare `torch`, `transformers`, or `pip` in `[project.dependencies]`).
  - **Upstream `hexgrad/misaki` `main` (`pyproject.toml`)**: Base `dependencies` adds **`pip>=25.0.1`** (so `spacy` can invoke `pip` inside `uv` environments alongside **`addict`** and **`regex`**), and `[project.optional-dependencies].en` adds **`torch`** and **`transformers`** (needed for neural OOV fallback) alongside `num2words`, `spacy`, `spacy-curated-transformers`, `phonemizer-fork`, and `espeakng-loader`. Installing from Git `main` with `[en]` therefore pulls both copyleft phonemizers and full PyTorch/Transformers stacks.
- **`en_core_web_sm==3.8.0` (`MIT`)**: Direct spaCy English statistical pipeline wheel used by `misaki.en.G2P` for POS tagging/homograph disambiguation; pre-installable directly from `github.com/explosion/spacy-models/releases` so zero runtime downloads or `pip` invocations are needed inside the container.
- **Copyleft dependencies pulled by standard installs**:
  - `phonemizer-fork==3.3.2` (`GPL-3.0-or-later`) & `phonemizer==3.6.0` (`GPL-3.0-or-later`, hard dependency of `kokoro-onnx==0.6.1`).
  - `espeakng-loader==0.2.4` (`MIT` Python loader bundling compiled **`espeak-ng` binaries under `GPL-3.0-or-later`**).
  - `num2words==0.5.14` (`LGPL`, pulled by `misaki[en]`).
- **Weak-copyleft transitive dependencies verified via PyPI**:
  - **`tqdm==4.70.1`** (`MPL-2.0 AND MIT`): Required directly by `spacy==3.8.18`, `huggingface-hub==2.5.0`, and `transformers==5.25.1`.
  - **`certifi==2026.11.20`** (`MPL-2.0`): Required directly by `requests==2.34.2`, which is required by `spacy==3.8.18`.

### 1.2 Full Verified Package & License Table

| Package | Inspected Pinned / Latest Version | License Expression / Classifier | Pulled By | Source / Manifest |
| :--- | :--- | :--- | :--- | :--- |
| `kokoro` | `0.9.4` (`uv.lock`: `0.9.2`) | `Apache-2.0` | Option 1 engine | PyPI `kokoro/0.9.4/json` & `hexgrad/kokoro/main` |
| `misaki` (PyPI) | `0.9.4` | `Apache-2.0` | Options 1 & 3 G2P | PyPI `misaki/0.9.4/json` (`addict`, `regex` base only) |
| `misaki` (`main`) | `0.9.4` git `main` | `Apache-2.0` | Upstream repo | Adds `pip>=25.0.1` base; adds `torch`, `transformers` to `[en]` |
| `kokoro-onnx` | `0.6.1` | `MIT` (wrapper) | Option 2 ONNX wrapper | Requires `phonemizer>=3.4.0`, `espeakng-loader>=0.2.4` |
| `onnxruntime` | `1.32.0` | `MIT` | Options 2 & 3 inference | PyPI `onnxruntime/1.32.0/json` |
| `spacy` | `3.8.18` (`uv.lock`: `3.8.4`) | `MIT` | `misaki[en]` / Option 3 | Requires `tqdm`, `requests`, `numpy`, `pydantic`, `thinc`, etc. |
| `en_core_web_sm` | `3.8.0` | `MIT` | `misaki.en.G2P` | Explosion `spacy-models` v3.8.0 release wheel |
| `spacy-curated-transformers` | `2.1.2` (`uv.lock`: `0.3.0`) | `MIT` | `misaki[en]` (`main` / PyPI) | Not required for `en_core_web_sm` POS-only Option 3 path |
| `addict` | `2.4.0` | `MIT` | `misaki` base | PyPI |
| `regex` | `2026.12.2` (`uv.lock`: `2024.11.6`) | `Apache-2.0 AND CNRI-Python` | `misaki` base, `transformers` | PyPI |
| `requests` | `2.34.2` | `Apache-2.0` | `spacy==3.8.18` | Pulls `certifi`, `urllib3`, `idna`, `charset_normalizer` |
| `tqdm` | `4.70.1` | **`MPL-2.0 AND MIT`** | `spacy`, `huggingface-hub`, `transformers` | PyPI `tqdm/json` |
| `certifi` | `2026.11.20` | **`MPL-2.0`** | `requests==2.34.2` (`spacy`) | PyPI `certifi/json` |
| `torch` | `2.15.0` (`uv.lock`: `2.6.0`) | `Apache-2.0 AND BSD/MIT...` | Option 1 & `FallbackNetwork` | PyPI |
| `transformers` | `5.25.1` (`uv.lock`: `4.48.3`/`4.51.3`) | `Apache-2.0` | Option 1 & `FallbackNetwork` | Pulls `huggingface-hub`, `tokenizers`, `safetensors`, `tqdm`, `kernels` |
| `huggingface-hub` | `2.5.0` (`uv.lock`: `0.28.1`/`0.30.2`) | `Apache-2.0` | `kokoro`, `transformers` | Pulls `tqdm`, `httpx2`, `hf-xet`, `filelock`, `pyyaml` |
| `num2words` | `0.5.14` | **`LGPL`** | `misaki[en]` | PyPI / `uv.lock` |
| `phonemizer-fork` | `3.3.2` | **`GPL-3.0-or-later`** | `misaki[en]` | PyPI / `uv.lock` |
| `phonemizer` | `3.6.0` | **`GPL-3.0-or-later`** | `kokoro-onnx` | `kokoro-onnx/pyproject.toml` |
| `espeakng-loader` | `0.2.4` | `MIT` wrapper + **`espeak-ng` (`GPL-3.0-or-later`)** | `misaki[en]`, `kokoro-onnx` | `thewh1teagle/espeakng-loader/LICENSE` |

### 1.3 `FallbackNetwork` Weight & Compute Impact

- Enabling `misaki`'s neural OOV fallback (`PeterReid/graphemes_to_phonemes_en_us`, `Apache-2.0`) uses a small BART checkpoint (`model.safetensors`: `3,011,692 B` / `~2.87 MiB`), **but instantiating `FallbackNetwork` requires `torch` (`2.15.0`) + `transformers` (`5.25.1`)**, materially increasing container image footprint (multi-hundred-MB PyTorch CPU libs vs. slim `onnxruntime`-only sidecar), cold-start RAM usage, and CPU latency per OOV batch compared to dictionary/custom-ONNX lookup.

### 1.4 Reassessed Permissive Path (Option 3) vs. Piper Sidecar

- **Strict Option 3 (`onnxruntime==1.32.0` + `misaki==0.9.4 --no-deps` + `spacy==3.8.18` + `en_core_web_sm==3.8.0` + `addict==2.4.0` + `regex==2026.12.2` + custom English number/OOV normalization)**:
  - **Eliminates**: All **`GPL-3.0-or-later`** (`espeak-ng`, `espeakng-loader`, `phonemizer*`) and **`LGPL`** (`num2words`) dependencies, as well as `pip` (`spacy` runtime downloads skipped when `en_core_web_sm==3.8.0` wheel is pre-installed at build time).
  - **Retains weak-copyleft / multi-license packages**: `spacy==3.8.18` brings in `tqdm==4.70.1` (`MPL-2.0 AND MIT`) and `requests==2.34.2` -> `certifi==2026.11.20` (`MPL-2.0`); `regex` carries `Apache-2.0 AND CNRI-Python`. Note that `tqdm` offers an `MIT` choice under `MPL-2.0 AND MIT`, while `certifi` is standalone **`MPL-2.0`** (unless isolated/stubbed if zero-network container never loads `requests` HTTPS CAs, though `spacy`'s dependency metadata still lists `requests`).

| Dimension | Current Piper Sidecar (`piper-tts==1.9.0`) | Permissive Kokoro ONNX Path (Option 3) |
| :--- | :--- | :--- |
| **Copyleft Footprint** | **`GPL-3.0-or-later`** (`piper-tts` + static `espeak-ng`) | Zero GPL/LGPL; includes **`MPL-2.0`** (`certifi`, dual-licensed `tqdm`) via `spacy` |
| **Image Redistribution** | Internal/staging only pending counsel approval | Feasible with Apache-2.0, MIT, BSD, CC-BY (dataset), and MPL-2.0 compliance |
| **Voice Provenance** | 6 individually audited `MODEL_CARD` chains (`COMMERCIAL_USE.md`) | Upstream summary states permissive + closed-TTS synthetic English audio; per-speaker cards not itemized |
| **Output Rate** | `22,050 Hz` (upsampled to `24,000 Hz` in TypeScript) | **`24,000 Hz` native** |
| **Estimated Migration Effort** | Currently running & verified | **1–2 days** to swap HTTP sidecar, replace `num2words`, and QA English OOV pronunciation |

---

## 2. License Obligations

1. **Apache-2.0 (`Kokoro-82M`, `misaki`, `onnx-community` weights)**: Preserve `LICENSE` and `NOTICE` notices when redistributing weights/sidecar images.
2. **Dataset Attributions (`hexgrad/Kokoro-82M/README.md`)**: Upstream discloses **`Koniwa` (`<1h`, `CC BY 3.0`)** and **`SIWIS` (`<11h`, `CC BY 4.0`)** in Kokoro v1.0 multilingual training data (Japanese/French) alongside English public-domain, Apache/MIT, and closed-model synthetic audio. Retain the model card attribution notices if weights or images are distributed.
3. **`MPL-2.0` (`certifi`, `tqdm` if chosen under MPL)**: Requires preserving source availability / notices for any modified `certifi`/`tqdm` files (unmodified upstream wheels require no broader application copyleft relicensing).
4. **`MIT` / `BSD-3-Clause` / `CNRI-Python` (`onnxruntime`, `spacy`, `en_core_web_sm`, `addict`, `numpy`, `regex`)**: Retain copyright and permission notices in image/distribution artifacts.

---

## 3. Unresolved Technical Questions

1. **English OOV Pronunciation Quality Without `espeak-ng` or PyTorch BART**: Replacing `phonemizer`/`espeak-ng` with `fallback=None` skips unknown words, while PyTorch `FallbackNetwork` adds large dependencies and CPU latency. Can custom CMUdict/phonetic rules or an ONNX-converted `graphemes_to_phonemes_en_us` handle domain terms (`Kubernetes`, `WebAssembly`, `PostgreSQL`, `Marvedge`) within sidecar memory and latency budgets?
2. **Pure-Python Number Normalization Parity**: Does a small Apache/MIT English number-to-words normalizer cover currency, ordinals, decimals, and years at parity with `num2words`?
3. **Offline Build Verification (`spacy` without runtime `pip`)**: Confirm `misaki==0.9.4 --no-deps` + pinned Option 3 requirements with `--require-hashes` loads pre-installed `en_core_web_sm==3.8.0` cleanly with `read_only: true` and zero outbound network access.

---

## 4. Unresolved Legal Questions

1. **Synthetic Training-Data Provenance Acceptance**: Does Legal accept Kokoro's aggregate statement (*public domain + Apache/MIT + closed commercial TTS synthetic audio*, plus `CC BY 3.0`/`CC BY 4.0` non-English corpora) for commercial external use without per-voice dataset `MODEL_CARD`s like Piper?
2. **`MPL-2.0` Transitive Dependency Approval (`certifi`, `tqdm`)**: Confirm Legal approves `MPL-2.0` runtime wheels inside an unredistributed or distributed Python sidecar container, versus keeping Piper (`GPL-3.0-or-later`) internal-only.
3. **Migration Trigger Decision**: Legal/Product decision on whether internal/staging Piper (`piper-tts==1.9.0`) suffices or if external launch requires engineering to implement Kokoro Option 3.
