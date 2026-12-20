"""Prime ~/.cache/hermes-lite/models.json from Hermes' local model inventory.

Run by hermes-lite in the background when its cache is missing/stale. Discovery can make
network /models calls (~20 s cold), hence the cache; failures exit non-zero silently.
"""
import json
import os
import sys

HOME = os.path.expanduser("~")


def hermes_home():
    env = os.environ.get("HERMES_HOME", "").strip()
    if env:
        return env
    local = os.environ.get("LOCALAPPDATA", "")
    if os.name == "nt" and local:
        cand = os.path.join(local, "hermes")
        if os.path.isfile(os.path.join(cand, "config.yaml")):
            return cand
    return os.path.join(HOME, ".hermes")


HH = hermes_home()
for p in (os.path.join(HH, "hermes-agent"), os.path.join(HH, ".hermes", "hermes-agent")):
    if os.path.isdir(p):
        sys.path.insert(0, p)
try:
    import yaml
    cfg = yaml.safe_load(open(os.path.join(HH, "config.yaml"), encoding="utf-8"))
    mdl = cfg.get("model") or {}
    info = {
        "model": mdl.get("default") or "",
        "provider": mdl.get("provider") or "",
        "base_url": mdl.get("base_url") or "",
    }
    from acp_adapter.gateway_session_meta import model_state
    state = model_state(info)
    if state is None:
        sys.exit(1)
    data = state.model_dump(by_alias=True, exclude_none=True)
    if not data.get("availableModels"):
        sys.exit(1)
    out_dir = os.path.join(HOME, ".cache", "hermes-lite")
    os.makedirs(out_dir, exist_ok=True)
    tmp = os.path.join(out_dir, "models.json.tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh)
    os.replace(tmp, os.path.join(out_dir, "models.json"))
except SystemExit:
    raise
except Exception as exc:  # boundary: background helper, never noisy
    print(f"prime_models: {exc}", file=sys.stderr)
    sys.exit(1)
