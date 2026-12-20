"""Parità fra i codici errore del backend e le traduzioni del frontend.

Ogni codice emesso dall'API deve avere una voce in
``frontend/src/lib/apiErrors.ts`` (italiano e inglese): altrimenti in
inglese resta visibile il ``detail`` italiano.
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def backend_codes() -> set[str]:
    codes: set[str] = {"error"}
    for path in (ROOT / "backend/app").rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        codes.update(re.findall(r'ApiError\(\s*\d+\s*,\s*"([a-z0-9_.]+)"', text))
        codes.update(re.findall(r'\bcode\s*=\s*"([a-z0-9_.]+)"', text))
    errors_py = (ROOT / "backend/app/errors.py").read_text(encoding="utf-8")
    codes.update(re.findall(r'\(\s*"[^"]*"\s*,\s*"([a-z0-9_.]+)"\s*\)', errors_py))
    return codes


def frontend_codes() -> set[str]:
    text = (ROOT / "frontend/src/lib/apiErrors.ts").read_text(encoding="utf-8")
    keys = set(re.findall(r"^\s*'([a-z0-9_.]+)':", text, re.MULTILINE))
    if re.search(r"^\s*error:\s*\{", text, re.MULTILINE):
        keys.add("error")
    return keys


def test_every_backend_error_code_has_an_italian_and_english_translation():
    missing = sorted(backend_codes() - frontend_codes())
    assert not missing, f"codici senza traduzione in apiErrors.ts: {missing}"


def test_translations_have_both_languages():
    text = (ROOT / "frontend/src/lib/apiErrors.ts").read_text(encoding="utf-8")
    for code in sorted(backend_codes()):
        if code == "error":
            continue
        pattern = rf"'{re.escape(code)}':\s*\{{[^}}]*it:\s*'[^']+',[^}}]*en:\s*'[^']+'"
        pattern_multiline = (
            rf"'{re.escape(code)}':\s*\{{[^}}]*?it:\s*(['\"]).+?\1,\s*en:\s*(['\"]).+?\2"
        )
        assert re.search(pattern, text, re.DOTALL) or re.search(
            pattern_multiline, text, re.DOTALL
        ), f"traduzione IT/EN incompleta per {code}"
