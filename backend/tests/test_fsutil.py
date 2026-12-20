"""Scritture atomiche dei file di stato (case.json, config.json).

``Path.write_text`` tronca e riscrive: una richiesta concorrente che legge il
file nel mezzo riceve JSON troncato e risponde 500. Questi test coprono
l'invariante che conta - chi legge vede sempre un contenuto completo.
"""

import json
import threading

from app.fsutil import write_text_atomic


def test_writes_content_and_leaves_no_temp_files(tmp_path):
    target = tmp_path / "sub" / "case.json"

    write_text_atomic(target, '{"a": 1}')

    assert json.loads(target.read_text()) == {"a": 1}
    assert [p.name for p in target.parent.iterdir()] == ["case.json"]


def test_overwrite_replaces_previous_content(tmp_path):
    target = tmp_path / "config.json"
    write_text_atomic(target, '{"solver": "simpleFoam"}')
    write_text_atomic(target, '{"solver": "buoyantSimpleFoam"}')

    assert json.loads(target.read_text())["solver"] == "buoyantSimpleFoam"


def test_reader_never_sees_partial_content(tmp_path):
    target = tmp_path / "case.json"
    write_text_atomic(target, json.dumps({"data": "x" * 10}))
    big = json.dumps({"data": "x" * 200_000})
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
            write_text_atomic(target, json.dumps({"data": "y" * 10}))
    finally:
        stop.set()
        thread.join()

    assert errors == []
