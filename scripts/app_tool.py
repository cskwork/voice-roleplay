"""Helpers for the ./app launcher (PRD §14.3). Standard library only, except `download` (huggingface_hub).

  verify   [--full]            check model files against models.lock.json (size always; sha256, cached by size+mtime)
  download [--only DIR,...]    fetch missing/mismatched model files at the pinned revisions (setup only); --only limits
                               it to models whose local_dir is listed (e.g. models/kokoro,models/Qwen3-ASR-0.6B)
  doctor   [--full]            hardware, runtimes, models, ports, voices, offline readiness as a table
  disk                         is there room for what setup still has to add? (exit 1 = no)
  preflight                    fast checks before `./app start` (no hashing, no network)
  wait-ready PID [TIMEOUT_S]   poll the gateway's /api/health until realtime mode is available
  mode                         print the configured mode (local | api)

API mode (VR_MODE=api, `--api`, or `mode = "api"` in services/gateway/config.toml): each part picks its engine
(services/gateway/src/vr_gateway/engines.py; default: Claude CLI for text, local Qwen3-ASR without OPENAI_API_KEY, local
Kokoro without OPENROUTER_API_KEY). doctor and preflight check the gateway environment, the web build, the bundled
Silero VAD file, the CLI or the local model files of the engines in use, and only the keys those engines need. Key
values are never printed or written anywhere; only "set"/"missing" is shown.

Exit code 0 = ok, 1 = a check failed. Nothing here logs transcripts or other user data.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "models.lock.json"
HASH_CACHE = ROOT / "var" / "cache" / "model_hashes.json"
PORTS = {name: int(os.environ.get(f"VR_{name.upper()}_PORT", default))
         for name, default in (("gateway", 8710), ("asr", 8711), ("tts", 8712), ("llm", 8713), ("pron", 8714))}
VENVS = {"gateway": "services/gateway/.venv", "asr": "workers/asr/.venv", "tts": "workers/tts/.venv"}
# Optional pronunciation worker (PROTOCOL §12): installed by setup, never required by start.
OPTIONAL_VENVS = {"pron": "workers/pronunciation/.venv"}
PIDFILES = ROOT / "var" / "run"
GATEWAY_CONFIG = ROOT / "services/gateway/config.toml"
SILERO = ROOT / "services/gateway/assets/silero_vad.onnx"
SILERO_SHA256 = "1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3"  # SILERO_VAD_SOURCE.md


def _load_engines():
    """vr_gateway/engines.py is standard library only: load it by path (the launcher has no gateway environment)."""
    import importlib.util

    spec = importlib.util.spec_from_file_location("vr_engines", ROOT / "services/gateway/src/vr_gateway/engines.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


engines = _load_engines()
API_KEY_ENV = dict(engines.KEY_ENV)
LOCAL_MODEL_DIRS = {"local": "models/Qwen3-ASR-0.6B", "kokoro": "models/kokoro"}


def configured_mode(args: list[str] | None = None) -> str:
    """--api flag, then VR_MODE, then `mode = "..."` in the [gateway] table of config.toml (default local)."""
    if args and "--api" in args:
        return "api"
    env = os.environ.get("VR_MODE", "").strip().lower()
    if env:
        return env
    text = GATEWAY_CONFIG.read_text() if GATEWAY_CONFIG.exists() else ""
    gateway = text.split("[gateway]", 1)[1].split("\n[", 1)[0] if "[gateway]" in text else ""
    m = re.search(r'^\s*mode\s*=\s*"(\w+)"', gateway, re.M)
    return m.group(1) if m else "local"


def api_table() -> dict[str, str]:
    """The `*_provider` settings of the [api] table of config.toml: tomllib like the gateway, or (a launcher Python
    older than 3.11) a regex that accepts both quote styles."""
    text = GATEWAY_CONFIG.read_text() if GATEWAY_CONFIG.exists() else ""
    try:
        import tomllib
    except ImportError:
        tomllib = None
    if tomllib is not None:
        api = tomllib.loads(text).get("api", {}) if text else {}
        return {k: str(api[k]) for k in ("llm_provider", "asr_provider", "tts_provider") if k in api}
    api = text.split("\n[api]", 1)[1].split("\n[", 1)[0] if "\n[api]" in text else ""
    out = {}
    for key in ("llm_provider", "asr_provider", "tts_provider"):
        m = re.search(rf'^\s*{key}\s*=\s*["\']([\w-]+)["\']', api, re.M)
        if m:
            out[key] = m.group(1)
    return out


def api_engines() -> dict[str, str]:
    """Resolved engines (raises ValueError for an unknown setting)."""
    return engines.resolve(os.environ, api_table())


def key_rows() -> list[tuple[str, bool]]:
    """(env var, set?) for each key the chosen engines need. Values are never read beyond a presence check."""
    return [(API_KEY_ENV[n], bool(os.environ.get(API_KEY_ENV[n], "").strip()))
            for n in engines.required_keys(api_engines())]


def api_mode_summary() -> str:
    return engines.summary(api_engines())


def cli_rows(eng: dict[str, str]) -> list[tuple[str, bool, str]]:
    """(check, ok, detail) for a CLI text engine: installed on PATH (its login is checked by the first request)."""
    binary = {"claude-cli": "claude", "codex-cli": "codex"}.get(eng["llm"])
    if not binary:
        return []
    path = shutil.which(binary)
    return [(f"cli {binary}", bool(path), (run([path, "--version"]) or path) if path
             else f"{binary} not on PATH (install it and log in on this machine)")]


def local_model_problems(eng: dict[str, str]) -> list[str]:
    """Missing local pieces of the API-mode engines: Qwen3-ASR worker env + model, Kokoro model files."""
    problems = []
    dirs = {LOCAL_MODEL_DIRS[e] for e in (eng["asr"], eng["tts"]) if e in LOCAL_MODEL_DIRS}
    if eng["asr"] == "local" and not venv_python("asr").exists():
        problems.append(f"{VENVS['asr']} missing (local transcription; run ./app setup --api)")
    bad: dict[str, int] = {}
    for rel, status, _ in check_models(full=False, hash_files=False):
        d = next((d for d in dirs if rel.startswith(d + "/")), None)
        if d and status in ("missing", "size", "hash", "feature-missing"):
            bad[d] = bad.get(d, 0) + 1
    problems += [f"{d}: {n} model file(s) missing or wrong size (run ./app setup --api)" for d, n in sorted(bad.items())]
    return problems


# ---------------------------------------------------------------- models


def lock_models() -> list[dict]:
    return [m for m in json.loads(LOCK.read_text())["models"] if m.get("files") and m.get("local_dir")]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(8 * 1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def check_models(full: bool, hash_files: bool = True, only: set[str] | None = None) -> list[tuple[str, str, str]]:
    """Rows (name, status, detail). status: ok | missing | size | hash | optional-missing | feature-missing.

    `feature-missing`: a file of an optional feature (model entry with `optional_feature`, e.g. pronunciation) that
    setup downloads but start does not require. Hashes are cached in var/cache/model_hashes.json keyed by size and mtime; `full` re-hashes everything."""
    cache = {} if (full and only is None) or not HASH_CACHE.exists() else json.loads(HASH_CACHE.read_text())
    if full and only is not None:
        cache = {rel: v for rel, v in cache.items() if not any(rel.startswith(d + "/") for d in only)}
    rows = []
    for model in lock_models():
        if only is not None and model["local_dir"] not in only:  # `--only`: never touch the other models' files
            continue
        for f in model["files"]:
            rel = f"{model['local_dir']}/{f['path']}"
            path = ROOT / rel
            required = f.get("required", True)
            if not path.is_file():
                status = "missing" if required else "optional-missing"
                if required and model.get("optional_feature"):
                    status = "feature-missing"
                rows.append((rel, status, "not downloaded"))
                continue
            st = path.stat()
            if st.st_size != f["bytes"]:
                rows.append((rel, "size", f"{st.st_size} bytes, expected {f['bytes']}"))
                continue
            if not hash_files:
                rows.append((rel, "ok", "size ok (hash not checked)"))
                continue
            key = f"{st.st_size}:{st.st_mtime_ns}"
            cached = cache.get(rel)
            digest = cached["sha256"] if cached and cached.get("key") == key else sha256(path)
            cache[rel] = {"key": key, "sha256": digest}
            rows.append((rel, "ok" if digest == f["sha256"] else "hash", "sha256 ok" if digest == f["sha256"] else "sha256 mismatch"))
    if hash_files:
        HASH_CACHE.parent.mkdir(parents=True, exist_ok=True)
        HASH_CACHE.write_text(json.dumps(cache, indent=1))
    return rows


def cmd_verify(args: list[str], only: set[str] | None = None) -> int:
    rows = check_models(full="--full" in args, only=only)  # `download --only`: just the models it fetched
    bad = [r for r in rows if r[1] not in ("ok", "optional-missing", "feature-missing")]
    for name, status, detail in rows:
        if status != "ok" or "--verbose" in args:
            print(f"  {status:<16} {name}  ({detail})")
    absent = sum(r[1] in ("optional-missing", "feature-missing") for r in rows)
    print(f"models: {len(rows) - len(bad) - absent}/{len(rows)} files ok" + (f", {absent} optional not downloaded" if absent else "")
          + (f", {len(bad)} problem(s)" if bad else ""))
    return 1 if bad else 0


def cmd_download(args: list[str]) -> int:
    only = None
    if "--only" in args:
        only = {d.strip().rstrip("/") for d in args[args.index("--only") + 1].split(",") if d.strip()}
    todo = {(r[0]) for r in check_models(full=False, only=only) if r[1] in ("missing", "size", "hash", "feature-missing")}
    for model in lock_models():
        if only is not None and model["local_dir"] not in only:
            continue
        src = model["source"]
        for f in model["files"]:
            rel = f"{model['local_dir']}/{f['path']}"
            if rel not in todo:
                continue
            print(f"  downloading {src['repo']}@{src['revision'][:10]} {f['path']} ({f['bytes'] / 1e6:.0f} MB)", flush=True)
            (ROOT / rel).unlink(missing_ok=True)
            if src["hub"] == "github":  # plain file at a pinned commit (CMUdict); checked by sha256 below
                url = src["url_template"].format(repo=src["repo"], revision=src["revision"], path=f["path"])
                (ROOT / rel).parent.mkdir(parents=True, exist_ok=True)
                with urllib.request.urlopen(url, timeout=120) as resp:
                    (ROOT / rel).write_bytes(resp.read())
                continue
            from huggingface_hub import hf_hub_download  # available in workers/asr/.venv

            hf_hub_download(repo_id=src["repo"], filename=f["path"], revision=src["revision"],
                            local_dir=str(ROOT / model["local_dir"]))
    return cmd_verify(["--full"], only)


# ---------------------------------------------------------------- disk space

# Decimal GB, as macOS shows them. The environments take about 5.5 GB together (docs/setup.md); the split is an estimate.
ENV_GB = {"gateway": 0.5, "asr": 1.5, "tts": 2.0, "pron": 1.5}
SPARE_GB = 4.0  # working room for unpacking, the web build, caches and swap


def setup_gb() -> tuple[float, float]:
    """(models, environments) in GB that `./app setup` still has to add."""
    todo = {r[0] for r in check_models(full=False, hash_files=False) if r[1] in ("missing", "size", "feature-missing")}
    models = sum(f["bytes"] for m in lock_models() for f in m["files"] if f"{m['local_dir']}/{f['path']}" in todo)
    return models / 1e9, sum(gb for name, gb in ENV_GB.items() if not venv_python(name).exists())


def disk_row(free_gb: float, models_gb: float, envs_gb: float) -> tuple[bool | None, str]:
    """(ok, detail) of the disk check: is there room for what setup still has to add?"""
    add = models_gb + envs_gb
    if add < 0.1:
        return (free_gb >= SPARE_GB or None), f"{free_gb:.0f} GB free, everything is installed"
    need = add + SPARE_GB
    detail = f"{free_gb:.0f} GB free, ./app setup needs about {need:.0f} GB"
    if free_gb >= need:
        return True, detail
    return False, f"{detail}: free up about {max(1, math.ceil(need - free_gb))} GB more (models {models_gb:.0f}, environments {envs_gb:.1f}, spare {SPARE_GB:.0f})"


def cmd_disk(_args: list[str]) -> int:
    ok, detail = disk_row(shutil.disk_usage(ROOT).free / 1e9, *setup_gb())
    print(f"Disk: {detail}")
    return 1 if ok is False else 0


# ---------------------------------------------------------------- doctor


def run(cmd: list[str], cwd: Path | None = None) -> str:
    try:
        out = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return (out.stdout + out.stderr).strip()


def port_owner(port: int) -> str | None:
    """None if free, else 'pid command' of the listener (best effort)."""
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", port)) != 0:
            return None
    out = run(["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-Fpc"])
    pid = next((line[1:] for line in out.splitlines() if line.startswith("p")), "?")
    name = next((line[1:] for line in out.splitlines() if line.startswith("c")), "?")
    return f"pid {pid} ({name})"


def our_pids() -> dict[str, int]:
    pids = {}
    for f in PIDFILES.glob("*.pid") if PIDFILES.exists() else []:
        try:
            pid = int(f.read_text().split()[0])
            os.kill(pid, 0)
            pids[f.stem] = pid
        except (ValueError, IndexError, ProcessLookupError, PermissionError):
            continue
    return pids


def venv_python(name: str) -> Path:
    return ROOT / {**VENVS, **OPTIONAL_VENVS}[name] / "bin" / "python"


def pkg_versions(name: str, pkgs: list[str]) -> str:
    py = venv_python(name)
    if not py.exists():
        return ""
    code = ("import importlib.metadata as m, sys\nout=[sys.version.split()[0]]\n"
            f"for p in {pkgs!r}:\n    try: out.append(p+' '+m.version(p))\n    except Exception: out.append(p+' -')\n"
            "print(', '.join(out))")
    return run([str(py), "-c", code])


def rows_doctor(full: bool) -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []

    def add(check: str, ok: bool | None, detail: str) -> None:
        rows.append((check, "OK" if ok else ("WARN" if ok is None else "FAIL"), detail))

    # Hardware
    chip = run(["sysctl", "-n", "machdep.cpu.brand_string"]) or platform.processor()
    mem = int(run(["sysctl", "-n", "hw.memsize"]) or 0) / 2**30
    add("hardware", platform.machine() == "arm64" and platform.system() == "Darwin" and mem >= 16,
        f"{platform.system()} {platform.mac_ver()[0]} {platform.machine()}, {chip}, {mem:.0f} GB RAM "
        "(validated profile: Apple M3 Pro 36 GB)")
    add("disk free", *disk_row(shutil.disk_usage(ROOT).free / 1e9, *setup_gb()))
    gpu = run(["llama-server", "--list-devices"])
    add("metal device", "MTL" in gpu or None, next((line.strip() for line in gpu.splitlines() if "MTL" in line), "no Metal device listed"))

    # Runtimes
    uv = shutil.which("uv") or str(Path.home() / ".local/bin/uv")
    add("uv", Path(uv).exists(), run([uv, "--version"]) or "not found (https://docs.astral.sh/uv/)")
    add("python (launcher)", sys.version_info >= (3, 10), sys.version.split()[0])
    for name, pkgs in (("gateway", ["onnxruntime", "fastapi", "vr-feedback"]),
                       ("asr", ["torch", "transformers", "qwen-asr"]),
                       ("tts", ["torch", "torchaudio", "transformers", "onnxruntime", "mlx", "mlx-audio-plus"])):
        v = pkg_versions(name, pkgs)
        add(f"env {name}", bool(v) and not any(part.endswith(" -") for part in v.split(", ")[1:]),
            v or f"missing {VENVS[name]} (run ./app setup)")
    v = pkg_versions("pron", ["torch", "transformers", "qwen-asr", "pyworld"])
    add("env pron (optional)", (bool(v) and not any(part.endswith(" -") for part in v.split(", ")[1:])) or None,
        v or f"not installed ({OPTIONAL_VENVS['pron']}): pronunciation analysis off, recorded practice works without it")
    node = run(["node", "--version"])
    add("node", node.startswith("v") or None, node or "not on PATH (only needed for setup: npm ci + build)")
    llama = run(["llama-server", "--version"])
    ver = next((line for line in llama.splitlines() if line.startswith("version")), "")
    add("llama-server", bool(ver), ver or "not found (brew install llama.cpp)")
    server_json = json.loads((ROOT / "config/llm/server.json").read_text())
    add("llama-server flags", all(f in server_json["args"] for f in ("--no-kv-unified", "--cache-prompt"))
        and server_json.get("env", {}).get("LLAMA_API_KEY") == "${VR_WORKER_TOKEN}",
        "config/llm/server.json: -np 2 --no-kv-unified --cache-prompt, LLAMA_API_KEY=worker token")

    # Vendor + web build
    vendor = ROOT / "vendor/CosyVoice"
    want = json.loads(LOCK.read_text())["vendor"]["CosyVoice"]["commit"]
    have = run(["git", "-C", str(vendor), "rev-parse", "HEAD"]) if (vendor / ".git").exists() else ""
    add("vendor/CosyVoice", have == want, f"{have[:10] or 'missing'} (pinned {want[:10]})")
    add("web build", (ROOT / "apps/web/dist/index.html").exists(), "apps/web/dist" + ("" if (ROOT / "apps/web/dist/index.html").exists() else " missing"))

    # Models
    mrows = check_models(full=full)
    bad = [r for r in mrows if r[1] not in ("ok", "optional-missing", "feature-missing")]
    optional = [r for r in mrows if r[1] in ("optional-missing", "feature-missing")]
    for model in lock_models():
        mine = [r for r in mrows if r[0].startswith(model["local_dir"] + "/")]
        problems = [f"{Path(r[0]).name}: {r[1]}" for r in mine if r[1] not in ("ok", "optional-missing", "feature-missing")]
        absent = sum(r[1] in ("optional-missing", "feature-missing") for r in mine)
        detail = "; ".join(problems) if problems else f"{len(mine) - absent} files, sha256 ok"
        if absent and not problems:
            detail = "optional, not downloaded" if absent == len(mine) else f"{detail}; {absent} optional file(s) not downloaded"
        feature = model.get("optional_feature")
        if feature and absent and not problems:
            detail += f" ({feature} feature off; ./app setup downloads it)"
        add(f"model {model['id']}", (not problems) and (None if feature and absent else True),
            f"{model['source']['repo']}@{model['source']['revision'][:10]}: {detail}")
    placeholders = [m["id"] for m in json.loads(LOCK.read_text())["models"] if not m.get("files")]
    if placeholders:
        add("lock placeholders", None, f"not pinned yet: {', '.join(placeholders)}")

    # Voices
    voices = sorted(p.name for p in (ROOT / "content/voices").iterdir() if (p / "prompt.wav").exists()) \
        if (ROOT / "content/voices").exists() else []
    dev = [v for v in voices if "개발용" in (ROOT / "content/voices" / v / "SOURCE.md").read_text(errors="ignore")]
    add("voices", bool(voices), f"{', '.join(voices) or 'none'}" + (f" — development voices, replace before release: {', '.join(dev)}" if dev else ""))
    if dev:
        rows[-1] = (rows[-1][0], "WARN", rows[-1][2])

    # Ports
    running = our_pids()
    for name, port in PORTS.items():
        if name == "pron" and not venv_python("pron").exists():
            continue  # optional worker not installed: its port is irrelevant
        owner = port_owner(port)
        if owner is None:
            add(f"port {port} ({name})", True, "free")
        else:
            pid = owner.split()[1]
            ours = pid in {str(p) for p in running.values()}
            add(f"port {port} ({name})", True if ours else False, owner + (" — this app" if ours else " — used by another process"))

    # Offline readiness: everything needed at runtime is local, and runtime never downloads.
    offline = not bad and bool(have == want) and (ROOT / "apps/web/dist/index.html").exists() and bool(voices) \
        and all(venv_python(n).exists() for n in VENVS)
    add("offline readiness", offline,
        "all runtime files local; workers start with HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1"
        + (f"; optional files not downloaded: {len(optional)}" if optional else ""))
    return rows


def rows_doctor_api() -> list[tuple[str, str, str]]:
    """API mode (PROTOCOL §11): no model downloads, no worker environments, no llama-server."""
    rows: list[tuple[str, str, str]] = []

    def add(check: str, ok: bool | None, detail: str) -> None:
        rows.append((check, "OK" if ok else ("WARN" if ok is None else "FAIL"), detail))

    try:
        eng = api_engines()
    except ValueError as exc:
        add("mode", False, f"api: {exc}")
        return rows
    add("mode", True, api_mode_summary())
    for check, ok, detail in cli_rows(eng):
        add(check, ok, detail)
    for problem in local_model_problems(eng):
        add("local model", False, problem)
    disk = shutil.disk_usage(ROOT).free / 2**30
    add("disk free", disk >= 6 or None, f"{disk:.0f} GB free (API mode with the local voice and transcription needs "
        "about 6 GB: models ~2 GB, the ASR environment ~3 GB)")
    uv = shutil.which("uv") or str(Path.home() / ".local/bin/uv")
    add("uv", Path(uv).exists(), run([uv, "--version"]) or "not found (https://docs.astral.sh/uv/)")
    add("python (launcher)", sys.version_info >= (3, 10), sys.version.split()[0])
    v = pkg_versions("gateway", ["onnxruntime", "fastapi", "websockets", "soxr", "vr-feedback", "kokoro-onnx",
                                 "anthropic"])
    add("env gateway", bool(v) and not any(part.endswith(" -") for part in v.split(", ")[1:]),
        v or f"missing {VENVS['gateway']} (run ./app setup --api)")
    dist = ROOT / "apps/web/dist/index.html"
    detail = "apps/web/dist" if dist.exists() else "apps/web/dist missing (run ./app setup --api)"
    prefix = os.environ.get("VR_PATH_PREFIX", "").strip().strip("/")
    if dist.exists() and prefix:
        built_for_prefix = f'src="/{prefix}/' in dist.read_text() or f'href="/{prefix}/' in dist.read_text()
        detail += f"; built for /{prefix}/" if built_for_prefix else \
            f"; NOT built for /{prefix}/ (rebuild: VR_WEB_BASE=/{prefix}/ ./app setup --api)"
        add("web build", built_for_prefix, detail)
    else:
        add("web build", dist.exists(), detail)
    ok = SILERO.is_file() and sha256(SILERO) == SILERO_SHA256
    add("model silero-vad", ok, f"{SILERO.relative_to(ROOT)} ({SILERO.stat().st_size / 1e6:.1f} MB, sha256 "
        f"{'ok' if ok else 'mismatch'})" if SILERO.is_file() else "services/gateway/assets/silero_vad.onnx missing")
    for var, present in key_rows():
        add(f"key {var}", present, "set (value not shown)" if present else "missing: export it in the gateway's environment")
    origins = os.environ.get("VR_PUBLIC_ORIGINS", "").strip()
    add("proxy", True, f"public origins: {origins or '-'}; path prefix: {('/' + prefix) if prefix else '-'}")
    shared = os.environ.get("VR_SHARED", "").strip().lower() in ("1", "true", "yes", "on")
    add("shared mode", True, "on (sessions per browser, cap " + (os.environ.get("VR_MAX_SESSIONS") or "35")
        + ", history off)" if shared else "off (single learner; set VR_SHARED=1 for a class)")
    owner = port_owner(PORTS["gateway"])
    if owner is None:
        add(f"port {PORTS['gateway']} (gateway)", True, "free")
    else:
        ours = owner.split()[1] in {str(p) for p in our_pids().values()}
        add(f"port {PORTS['gateway']} (gateway)", ours, owner + (" — this app" if ours else " — used by another process"))
    return rows


def cmd_mode(args: list[str]) -> int:
    print(configured_mode(args))
    return 0


def cmd_doctor(args: list[str]) -> int:
    rows = rows_doctor_api() if configured_mode(args) == "api" else rows_doctor(full="--full" in args)
    w = max(len(r[0]) for r in rows)
    print(f"{'CHECK'.ljust(w)}  STATUS  DETAIL")
    print(f"{'-' * w}  ------  {'-' * 40}")
    for check, status, detail in rows:
        print(f"{check.ljust(w)}  {status:<6}  {detail}")
    fails = [r for r in rows if r[1] == "FAIL"]
    print(f"\n{len(fails)} failed, {sum(r[1] == 'WARN' for r in rows)} warning(s)")
    return 1 if fails else 0


def preflight_api() -> list[str]:
    problems = []
    if not venv_python("gateway").exists():
        problems.append(f"{VENVS['gateway']} missing (run ./app setup --api)")
    if not (ROOT / "apps/web/dist/index.html").exists():
        problems.append("web build missing (apps/web/dist; run ./app setup --api)")
    if not SILERO.is_file():
        problems.append("services/gateway/assets/silero_vad.onnx missing")
    try:
        eng = api_engines()
    except ValueError as exc:
        problems.append(f"{exc} (VR_API_*_PROVIDER or [api] *_provider)")
        return problems
    problems += [detail for _, ok, detail in cli_rows(eng) if not ok]
    problems += local_model_problems(eng)
    if eng["asr"] == "local":
        owner = port_owner(PORTS["asr"])
        if owner:
            problems.append(f"port {PORTS['asr']} (asr) is in use by {owner}")
    missing = [var for var, present in key_rows() if not present]
    if missing:
        problems.append(f"API key(s) not set in the environment: {', '.join(missing)}")
    owner = port_owner(PORTS["gateway"])
    if owner:
        problems.append(f"port {PORTS['gateway']} (gateway) is in use by {owner}")
    return problems


def model_problems(rows: list[tuple[str, str, str]]) -> list[str]:
    """One line per model, not per file. Missing optional features do not stop the start (./app doctor lists them)."""
    count: dict[str, int] = {}
    for rel, status, _ in rows:
        if status in ("missing", "size", "hash"):
            model = "/".join(rel.split("/")[:2])
            count[model] = count.get(model, 0) + 1
    return [f"{model}: {n} file(s) not downloaded or damaged" for model, n in count.items()]


def cmd_preflight(args: list[str]) -> int:
    if configured_mode(args) == "api":
        problems = preflight_api()
        for p in problems:
            print(f"  - {p}")
        return 1 if problems else 0
    problems = []
    for name in VENVS:
        if not venv_python(name).exists():
            problems.append(f"{VENVS[name]} missing")
    if not (ROOT / "vendor/CosyVoice/.git").exists():
        problems.append("vendor/CosyVoice missing")
    if not (ROOT / "apps/web/dist/index.html").exists():
        problems.append("web build missing (apps/web/dist)")
    problems += model_problems(check_models(full=False, hash_files=False))
    if problems:
        print("Not installed yet, or the installation is incomplete. Run: ./app setup")
    if not shutil.which("llama-server"):  # setup does not install it
        problems.append("llama-server not on PATH (brew install llama.cpp)")
    for name, port in PORTS.items():
        if name == "pron" and not venv_python("pron").exists():
            continue
        owner = port_owner(port)
        if owner:
            problems.append(f"port {port} ({name}) is in use by {owner}")
    for p in problems:
        print(f"  - {p}")
    return 1 if problems else 0


# ---------------------------------------------------------------- start


def cmd_wait_ready(args: list[str]) -> int:
    pid, timeout = int(args[0]), float(args[1]) if len(args) > 1 else 900.0
    url = f"http://127.0.0.1:{os.environ.get('VR_GATEWAY_PORT', PORTS['gateway'])}/api/health"
    deadline, last = time.monotonic() + timeout, ""
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            print("  gateway exited during start-up (see var/log/gateway.log)")
            return 1
        try:
            with urllib.request.urlopen(url, timeout=3) as resp:
                health = json.load(resp)
        except (OSError, ValueError):
            health = None
        if health:
            workers, cache = health["workers"], health.get("tts_cache") or {}
            # API mode: a hosted engine that is not ready has no key; a CLI or a model on this machine is loading.
            eng = health.get("engines") or {}

            def waiting(part: str) -> str:
                if health.get("mode") != "api":
                    return "loading"
                return "no key" if eng.get(part) in engines.NEEDS_KEY or not eng else "loading"

            state = " ".join(f"{k}={'ready' if workers[k]['ready'] else waiting(k)}" for k in ("asr", "tts", "llm", "vad"))
            # Optional pronunciation worker: waited for while its process runs; if it exits, start goes on without it.
            pron_pid = our_worker_pids(("pron",)).get("pron")
            pron_running = pron_pid is not None and alive(pron_pid)
            if "pron" in workers:
                state += f" pron={'ready' if workers['pron']['ready'] else ('loading' if pron_running else 'off')}"
            pron_pending = "pron" in workers and not workers["pron"]["ready"] and pron_running
            total = cache.get("openings_total") or 0
            finished = (cache.get("openings_ready") or 0) + (cache.get("openings_failed") or 0)
            if workers["tts"]["ready"]:
                state += f", opening lines cached {cache.get('openings_ready', 0)}/{total or '?'}"
            if state != last:
                print(f"  {state}", flush=True)
                last = state
            # Warm-up (PRD §14.3): models loaded and every scenario's opening line pre-synthesized.
            if health["modes"]["realtime"]["available"] and (cache.get("status") == "done" or (total and finished >= total)) \
                    and not pron_pending:
                if cache.get("openings_failed"):
                    print(f"  warning: {cache['openings_failed']} opening line(s) failed to synthesize (see var/log/gateway.log)")
                return 0
            dead = [n for n, p in our_worker_pids().items() if not alive(p)]
            if dead:
                print(f"  worker(s) exited: {', '.join(dead)} (see var/log/<name>.log)")
                return 1
        time.sleep(1)
    print(f"  not ready after {timeout:.0f} s")
    return 1


def our_worker_pids(names: tuple[str, ...] = ("asr", "tts", "llm")) -> dict[str, int]:
    out = {}
    for name in names:
        f = PIDFILES / f"{name}.pid"
        if f.exists():
            try:
                out[name] = int(f.read_text().split()[0])
            except (ValueError, IndexError):
                continue
    return out


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # A zombie child counts as gone.
    return "Z" not in run(["ps", "-o", "stat=", "-p", str(pid)])


COMMANDS = {"verify": cmd_verify, "download": cmd_download, "doctor": cmd_doctor, "disk": cmd_disk, "preflight": cmd_preflight,
            "wait-ready": cmd_wait_ready, "mode": cmd_mode}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(__doc__)
        sys.exit(2)
    sys.exit(COMMANDS[sys.argv[1]](sys.argv[2:]))
