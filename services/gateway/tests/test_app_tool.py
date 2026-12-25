"""./app launcher rules: free disk space against what setup still has to add, and the start check's messages."""

from __future__ import annotations

import importlib.util

import pytest
from conftest import REPO

spec = importlib.util.spec_from_file_location("app_tool", REPO / "scripts/app_tool.py")
app_tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app_tool)


@pytest.mark.parametrize(("free", "models", "envs", "ok"), [
    (12, 14.8, 5.5, False),  # nothing downloaded, 12 GB free: used to say OK
    (24, 14.8, 5.5, False),
    (25, 14.8, 5.5, True),
    (12, 2.0, 0.0, True),  # most of it is already here
    (12, 0.0, 0.0, True),
    (2, 0.0, 0.0, None),  # installed but nearly full: a warning
])
def test_disk_row(free, models, envs, ok):
    assert app_tool.disk_row(free, models, envs)[0] is ok


def test_disk_row_says_how_much_is_missing():
    assert "free up about 13 GB more" in app_tool.disk_row(12, 14.8, 5.5)[1]


def test_setup_counts_only_what_it_downloads(monkeypatch, tmp_path):
    monkeypatch.setattr(app_tool, "ROOT", tmp_path)
    models, envs = app_tool.setup_gb()
    assert 14 < models < 16  # `required: false` files are never downloaded
    assert envs == pytest.approx(5.5)


def test_start_check_has_one_line_per_model():
    rows = [("models/a/x", "missing", ""), ("models/a/y", "size", ""), ("models/b/z", "missing", ""),
            ("models/c/z", "feature-missing", ""), ("models/d/z", "ok", "")]
    assert len(app_tool.model_problems(rows)) == 2


def test_start_check_asks_for_setup_only_when_setup_helps(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(app_tool, "ROOT", tmp_path)
    monkeypatch.setattr(app_tool, "venv_python", lambda name: tmp_path)
    monkeypatch.setattr(app_tool, "check_models", lambda **kw: [])
    monkeypatch.setattr(app_tool, "port_owner", lambda port: None)
    monkeypatch.setattr(app_tool.shutil, "which", lambda name: None)
    for path in ("vendor/CosyVoice/.git", "apps/web/dist"):
        (tmp_path / path).mkdir(parents=True)
    (tmp_path / "apps/web/dist/index.html").touch()
    assert app_tool.cmd_preflight(["--full"]) == 1
    out = capsys.readouterr().out
    assert "brew install llama.cpp" in out and "./app setup" not in out
    (tmp_path / "apps/web/dist/index.html").unlink()
    app_tool.cmd_preflight(["--full"])
    assert "Run: ./app setup" in capsys.readouterr().out
