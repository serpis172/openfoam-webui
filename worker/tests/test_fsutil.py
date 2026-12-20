"""Scrittura atomica dei report del worker (stessa funzione del backend).

``tasks.py`` scriveva mesh_report.json/residuals.json/report.json con
``Path.write_text``: l'API che li legge a meta' scrittura trova JSON
troncato. Qui si copre l'invariante: chi legge vede sempre un contenuto
completo e non restano file temporanei in giro.
"""

import json
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fsutil import write_text_atomic


def test_writes_content_and_leaves_no_temp_files(tmp_path):
    target = tmp_path / "postProcessing" / "mesh_report.json"

    write_text_atomic(target, '{"mesh_valid": true}')

    assert json.loads(target.read_text()) == {"mesh_valid": True}
    assert [p.name for p in target.parent.iterdir()] == ["mesh_report.json"]


def test_overwrite_replaces_previous_content(tmp_path):
    target = tmp_path / "report.json"
    write_text_atomic(target, '{"step": "blockMesh"}')
    write_text_atomic(target, '{"step": "checkMesh"}')

    assert json.loads(target.read_text())["step"] == "checkMesh"


def test_reader_never_sees_partial_content(tmp_path):
    target = tmp_path / "mesh_report.json"
    write_text_atomic(target, json.dumps({"cells": 1}))
    big = json.dumps({"cells": 1, "padding": "x" * 200_000})
    errors: list[Exception] = []
    stop = threading.Event()

    def reader():
        while not stop.is_set():
            try:
                json.loads(target.read_text())
            except Exception as exc:  # JSON troncato o file assente
                errors.append(exc)

    thread = threading.Thread(target=reader)
    thread.start()
    try:
        for _ in range(60):
            write_text_atomic(target, big)
            write_text_atomic(target, json.dumps({"cells": 1}))
    finally:
        stop.set()
        thread.join()

    assert errors == []


def test_write_error_does_not_leave_temp_files(tmp_path, monkeypatch):
    target = tmp_path / "report.json"
    write_text_atomic(target, '{"ok": true}')

    def boom(src, dst):
        raise OSError("disco pieno")

    monkeypatch.setattr("fsutil.os.replace", boom)

    try:
        write_text_atomic(target, '{"ok": false}')
    except OSError:
        pass

    assert [p.name for p in tmp_path.iterdir()] == ["report.json"]
    assert json.loads(target.read_text()) == {"ok": True}
