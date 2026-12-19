#!/usr/bin/env python3
"""Mana read-aloud helper for hermes-lite: the Najm portal's TTS pipeline as a line-JSON daemon.

Same voice/pipeline as the portal's read-aloud settings (piper-fa / voice mana with the hybrid
آوانگاری path: g2p persian-text-to-ipa-byt5 + ipa_to_piper, speed 0.75). The Najm portal
backend is imported in-process so text normalisation, G2P readings and piper phoneme mapping
are the portal's own code, not a copy.

The hermes-lite binary embeds this file and spawns it (with a python that can import the
portal backend) only after the user enabled read-aloud / asked for the model download.
Protocol: one JSON object per line on stdin, one JSON object per line on stdout; every reply
carries the request's id ("id").

  -> {"op": "check", "id": 1}
  <- {"id": 1, "state": "ok"} | {"id": 1, "state": "missing", "missing": ["piper-fa/mana/..."]}
  -> {"op": "download", "id": 2}            explicit user request: fetch missing weights
  <- {"id": 2, "state": "downloading"} ... {"id": 2, "state": "downloaded"} | {"id": 2, "state": "error", "error": "..."}
  -> {"op": "speak", "id": 3, "text": "..."}
  <- {"id": 3, "state": "speaking"} ; {"id": 3, "state": "done"} ; {"id": 3, "state": "error", "error": "..."}
  -> {"op": "stop"}
"""
import asyncio
import json
import os
import sys
import threading

HOME = os.path.expanduser("~")
CACHE = os.path.join(HOME, ".cache", "hermes-lite", "tts")
BACKEND = os.environ.get("MANA_TTS_BACKEND", "/data/Codes/najm-portal/backend")
MODELS = os.environ.get("MANA_TTS_MODELS", os.path.join(BACKEND, "tts_models"))
# Portal production settings (team.najm.ac /api/tts/catalog, captured for this helper).
MODEL_ID = "piper-fa"
VOICE_ID = "mana"
G2P_ID = "persian-text-to-ipa-byt5"
SPEED = 0.75
G2P_WORKERS = 3
MAX_CHARS = 1800          # portal max_chars is 2000; keep a margin and split long answers
MAX_TEXT = 20000

sys.path.insert(0, BACKEND)
os.chdir(BACKEND)


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def _specs():
    from app.tts.catalog import g2p_spec, model_spec, voice_spec
    spec = model_spec(MODEL_ID)
    return spec, voice_spec(spec, VOICE_ID), g2p_spec(G2P_ID)


def missing_files():
    """Weights this voice/pipeline still needs (catalog specs, filesystem only)."""
    out = []
    try:
        spec, voice, gspec = _specs()
    except Exception as exc:  # portal backend not importable / catalog moved
        return ["portal-backend: %s" % exc]
    voice_dir = os.path.join(MODELS, spec.id, voice.id)
    for name in voice.files:
        if not os.path.isfile(os.path.join(voice_dir, name)):
            out.append("%s/%s/%s" % (spec.id, voice.id, name))
    g2p_dir = os.path.join(MODELS, "g2p", gspec.id)
    for name in gspec.required_files:
        if not os.path.isfile(os.path.join(g2p_dir, name)):
            out.append("g2p/%s/%s" % (gspec.id, name))
    return out


def download_missing():
    from huggingface_hub import snapshot_download
    spec, voice, gspec = _specs()
    if any(not os.path.isfile(os.path.join(MODELS, spec.id, voice.id, n)) for n in voice.files):
        snapshot_download(voice.repo_id, local_dir=os.path.join(MODELS, spec.id, voice.id),
                          allow_patterns=list(voice.allow_patterns))
    if any(not os.path.isfile(os.path.join(MODELS, "g2p", gspec.id, n)) for n in gspec.required_files):
        snapshot_download(gspec.repo_id, local_dir=os.path.join(MODELS, "g2p", gspec.id),
                          allow_patterns=list(gspec.allow_patterns))


class Engine:
    """Lazily built portal TtsService + the organisation row the portal would read from DB."""

    def __init__(self):
        self.service = None
        self.row = None

    def build(self):
        from app.tts.config import TtsRuntimeConfig
        from app.tts.models import TtsSettings
        from app.tts.service import TtsService
        cfg = TtsRuntimeConfig(
            enabled=True, models_dir=MODELS, threads=4, g2p_threads=4,
            g2p_workers=G2P_WORKERS, g2p_max_instances=1,
            max_chars=2000, max_audio_seconds=180, cache_max_entries=64, cache_max_bytes=64000000,
            default_model=MODEL_ID, default_voice=VOICE_ID, default_g2p_model=G2P_ID,
            default_diacritics="minimal", default_speed=SPEED, requests_per_minute=1000000,
        )
        self.service = TtsService(cfg)
        self.row = TtsSettings(
            enabled=True, chat_enabled=True, agent_enabled=True,
            default_model=MODEL_ID, default_voice=VOICE_ID, g2p_enabled=True,
            default_g2p_model=G2P_ID, diacritics="minimal", shadda=False, speed=SPEED,
            max_chars=2000, cache_enabled=True, g2p_workers=G2P_WORKERS, g2p_instances=1,
            ipa_to_piper=True, emoji_names=False,
        )
        return self


def split_chunks(text):
    """Split on paragraph/sentence ends into <= MAX_CHARS pieces (portal limit is 2000)."""
    text = text.strip()
    if len(text) <= MAX_CHARS:
        return [text]
    pieces, cur = [], ""
    for para in text.split("\n"):
        para = para.strip()
        if not para:
            continue
        parts = [para] if len(para) <= MAX_CHARS else _split_sentences(para)
        for part in parts:
            while len(part) > MAX_CHARS:
                cur, part = (cur + " " + part[:MAX_CHARS]).strip(), part[MAX_CHARS:]
                if len(cur) > MAX_CHARS:  # a fresh over-long cur: force-cut
                    pieces.append(cur[:MAX_CHARS]); cur = cur[MAX_CHARS:]
            cand = (cur + " " + part).strip()
            if len(cand) > MAX_CHARS and cur:
                pieces.append(cur); cur = part
            else:
                cur = cand
    if cur:
        pieces.append(cur)
    return [p for p in pieces if p]


def _split_sentences(para):
    out, cur = [], ""
    for ch in para:
        cur += ch
        if ch in ".!?؟…؛;:":
            out.append(cur.strip()); cur = ""
    if cur.strip():
        out.append(cur.strip())
    # hard-cut any single sentence longer than the limit
    res = []
    for s in out:
        while len(s) > MAX_CHARS:
            res.append(s[:MAX_CHARS]); s = s[MAX_CHARS:]
        if s:
            res.append(s)
    return res


engine = Engine()
_lock = None


async def speak(text, req_id):
    if not text or not text.strip():
        emit({"id": req_id, "state": "error", "error": "empty_text"})
        return
    mis = missing_files()
    if mis:
        emit({"id": req_id, "state": "error", "error": "missing_model", "missing": mis})
        return
    if engine.service is None:
        await asyncio.to_thread(engine.build)
    svc, row = engine.service, engine.row
    os.makedirs(CACHE, exist_ok=True)
    proc = None
    files = []
    started = False
    try:
        from app.tts.schemas import TtsSynthesizeIn
        text = text[:MAX_TEXT]
        for chunk in split_chunks(text):
            payload = TtsSynthesizeIn(text=chunk, surface="chat")
            req = await svc.prepare_stream(payload, row, "")
            async for frame in svc.iter_frames(req):
                n = int.from_bytes(frame[:4], "big")
                wav = frame[4:4 + n]
                path = os.path.join(CACHE, "frame-%d-%s-%d.wav" % (os.getpid(), req_id, len(files)))
                with open(path, "wb") as fh:
                    fh.write(wav)
                files.append(path)
                if not started:
                    started = True
                    emit({"id": req_id, "state": "speaking"})
                if proc is not None:
                    await proc.wait()
                    try:
                        os.remove(files[-2])
                    except OSError:
                        pass
                proc = await asyncio.create_subprocess_exec(
                    "paplay", path, stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL)
        if proc is not None:
            await proc.wait()
        emit({"id": req_id, "state": "done"})
    except asyncio.CancelledError:
        if proc is not None and proc.returncode is None:
            proc.kill()
        raise
    except Exception as exc:  # noqa: BLE001 - the frame loop is the process boundary
        emit({"id": req_id, "state": "error", "error": str(exc)[:300]})
    finally:
        for path in files:
            try:
                os.remove(path)
            except OSError:
                pass


async def warm():
    if missing_files():
        return
    try:
        if engine.service is None:
            await asyncio.to_thread(engine.build)
        await engine.service.warmup(engine.row)
    except Exception:  # noqa: BLE001 - warmup is best effort
        pass


async def main():
    loop = asyncio.get_running_loop()
    q = asyncio.Queue()

    def reader():
        for line in sys.stdin:
            loop.call_soon_threadsafe(q.put_nowait, line)
        loop.call_soon_threadsafe(q.put_nowait, None)

    threading.Thread(target=reader, daemon=True).start()
    current = None
    asyncio.create_task(warm())
    while True:
        line = await q.get()
        if line is None:
            break
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        op, rid = msg.get("op"), msg.get("id")
        if op == "check":
            mis = missing_files()
            emit({"id": rid, "state": "missing" if mis else "ok", "missing": mis})
        elif op == "download":
            emit({"id": rid, "state": "downloading"})
            try:
                await asyncio.to_thread(download_missing)
                mis = missing_files()
                emit({"id": rid, "state": "error" if mis else "downloaded", "missing": mis})
            except Exception as exc:  # noqa: BLE001
                emit({"id": rid, "state": "error", "error": str(exc)[:300]})
        elif op == "stop":
            if current is not None and not current.done():
                current.cancel()
        elif op == "speak":
            if current is not None and not current.done():
                current.cancel()
                try:
                    await current
                except (asyncio.CancelledError, Exception):
                    pass
            current = asyncio.create_task(speak(msg.get("text") or "", rid))
    if current is not None and not current.done():
        current.cancel()


if __name__ == "__main__":
    asyncio.run(main())
