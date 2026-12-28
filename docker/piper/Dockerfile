FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIPER_MODELS_DIR=/models \
    PIPER_PORT=5050

# Dedicated non-root runtime user
RUN groupadd --system piper && \
    useradd --system --gid piper --no-create-home --shell /usr/sbin/nologin piper

COPY requirements.txt /app/requirements.txt

# Pinned CPU-only piper-tts==1.9.0 (GPL-3.0-or-later) + runtime dependencies verified against PyPI SHA-256 hashes
RUN pip install --no-cache-dir --require-hashes -r /app/requirements.txt && \
    rm -rf /root/.cache /tmp/*

# Pre-download all 6 verified voice models, companion configs, MODEL_CARDs, and base-chain MODEL_CARDs
# from immutable commit-pinned Hugging Face revisions, then verify all 20 SHA-256 checksums so runtime
# requires zero outbound network access.
RUN mkdir -p /models && \
    python -c "import urllib.request; \
repo = 'https://huggingface.co/rhasspy/piper-voices/resolve'; \
artifacts = [ \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx', 'en_US-ljspeech-medium.onnx'), \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json', 'en_US-ljspeech-medium.onnx.json'), \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/ljspeech/medium/MODEL_CARD', 'en_US-ljspeech-medium.MODEL_CARD'), \
  ('cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/mike/medium/en_US-mike-medium.onnx', 'en_US-mike-medium.onnx'), \
  ('0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/mike/medium/en_US-mike-medium.onnx.json', 'en_US-mike-medium.onnx.json'), \
  ('cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/mike/medium/MODEL_CARD', 'en_US-mike-medium.MODEL_CARD'), \
  ('e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/en_US-norman-medium.onnx', 'en_US-norman-medium.onnx'), \
  ('e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/en_US-norman-medium.onnx.json', 'en_US-norman-medium.onnx.json'), \
  ('e70533d22ac02da609b7427dd1a8bd5349295e98/en/en_US/norman/medium/MODEL_CARD', 'en_US-norman-medium.MODEL_CARD'), \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/en_US-kristin-medium.onnx', 'en_US-kristin-medium.onnx'), \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/en_US-kristin-medium.onnx.json', 'en_US-kristin-medium.onnx.json'), \
  ('bae641dcb5a608cff81ccaf7ff018baaca1a33e1/en/en_US/kristin/medium/MODEL_CARD', 'en_US-kristin-medium.MODEL_CARD'), \
  ('cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/joe/medium/en_US-joe-medium.onnx', 'en_US-joe-medium.onnx'), \
  ('0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/joe/medium/en_US-joe-medium.onnx.json', 'en_US-joe-medium.onnx.json'), \
  ('cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/joe/medium/MODEL_CARD', 'en_US-joe-medium.MODEL_CARD'), \
  ('2f358b6a560e3a913ebf509b2f3344f20b367f94/en/en_US/kathleen/medium/en_US-kathleen-medium.onnx', 'en_US-kathleen-medium.onnx'), \
  ('0ca208afc2a2ee102b1e961e72e0a7e4907be3d0/en/en_US/kathleen/medium/en_US-kathleen-medium.onnx.json', 'en_US-kathleen-medium.onnx.json'), \
  ('2f358b6a560e3a913ebf509b2f3344f20b367f94/en/en_US/kathleen/medium/MODEL_CARD', 'en_US-kathleen-medium.MODEL_CARD'), \
  ('e7229f7d33a10e145e109b886d661984201ac3c4/nl/nl_BE/rdh/medium/MODEL_CARD', 'nl_BE-rdh-medium.MODEL_CARD'), \
  ('cf910fb59f1d79ab3b625a63993a108751c6c25d/en/en_US/hifi_tts_92/medium/MODEL_CARD', 'en_US-hifi_tts_92-medium.MODEL_CARD'), \
]; \
[urllib.request.urlretrieve(f'{repo}/{src}', f'/models/{dst}') for src, dst in artifacts]" && \
    printf '%s\n' \
      '6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22  /models/en_US-ljspeech-medium.onnx' \
      '141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860  /models/en_US-ljspeech-medium.onnx.json' \
      'fbee1529c89d36b3fe76d7e9f3f832dce17f44900a52d76a9bda735654766b4d  /models/en_US-ljspeech-medium.MODEL_CARD' \
      '6876866e3dfadc7f044bc5e4fbac16c47b5a1e79eaec04e3bb0c2c6e9da8a857  /models/en_US-mike-medium.onnx' \
      '8c6e040667a91624501e4b30c460ef389ad3c995164788c89dd9522151ecbc4c  /models/en_US-mike-medium.onnx.json' \
      'ea592884aef014bdb262cd40f8dc1bbdfa34872de4c444b3c3a56c4cdaa8dcb2  /models/en_US-mike-medium.MODEL_CARD' \
      'b9739443232a80a59c7d18810dd856899bf16a7964725f5ab81ea49b1351cb71  /models/en_US-norman-medium.onnx' \
      '6c2db7f558a4a8deb9fe822583c1c5105f6c4e834dd0f9de8ad17a888ee9fe1d  /models/en_US-norman-medium.onnx.json' \
      '60eaf4d10009d1bd4a1aa555d337dae00f60421d72fee415b9139a021e7cb5d0  /models/en_US-norman-medium.MODEL_CARD' \
      '5849957f929cbf720c258f8458692d6103fff2f0e3d3b19c8259474bb06a18d4  /models/en_US-kristin-medium.onnx' \
      '5681426d4aead22195de70531eeeeddb46493cfaffc5764b2ea3db73428b651c  /models/en_US-kristin-medium.onnx.json' \
      '8c181b1d5f7d8152b914faab941fcbe6b8f0495e63e5189d6f27b8c68c8393fc  /models/en_US-kristin-medium.MODEL_CARD' \
      'abf4b998e34045cbd00eaf050de2de620f81ded6eb8b85a24b022a1c2b3f08d2  /models/en_US-joe-medium.onnx' \
      '9b91a652090ffa8a49e36569afa9acc8ead2b3a22a950e8e6ca11914f3e85d56  /models/en_US-joe-medium.onnx.json' \
      '4b319248135916e8f5433ce7a9fe5271026b05cb598bab05807b22cb17fd129b  /models/en_US-joe-medium.MODEL_CARD' \
      '173115e17ff8efb7aa895a4957fb0bccf7c6d9048d82f8c5821902a68f959cc3  /models/en_US-kathleen-medium.onnx' \
      '9cb87b28715abfe6d73a70df52283fe29849950ecce74d2c36556db91d93c124  /models/en_US-kathleen-medium.onnx.json' \
      'd3b55579642e55fede59e8ba0c5c6463d0ce09841fbffad4f657b77db8f11320  /models/en_US-kathleen-medium.MODEL_CARD' \
      'f1d4eccf1292d42057550d5261e4d39959c02a7c509d8516da9f2ffd661ab8d6  /models/nl_BE-rdh-medium.MODEL_CARD' \
      '62cafa98605100626d876aadcfd3dfa961cac263fa338b1fe17fe0989545e700  /models/en_US-hifi_tts_92-medium.MODEL_CARD' \
      | sha256sum -c - && \
    chmod -R 0444 /models/* && \
    chmod 0555 /models

COPY --chown=piper:piper server.py /app/server.py
RUN chmod 0444 /app/server.py /app/requirements.txt

USER piper

EXPOSE 5050

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import urllib.request, sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:5050/health', timeout=3).status == 200 else 1)"]

CMD ["python", "/app/server.py"]
