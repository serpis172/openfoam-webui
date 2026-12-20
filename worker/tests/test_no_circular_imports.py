"""Fase C3: le pipeline del worker non importano tasks (niente ciclo).

tasks.py importa i moduli pipeline e inietta se stesso con bind_ops(); un
import di tasks dentro una pipeline (anche locale a una funzione) ricrea
l'accoppiamento circolare che il test AST vieta.
"""

import ast
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent.parent
PIPELINE_MODULES = ("run_pipeline.py", "mesh_pipeline.py", "postprocessing.py", "terminal.py")


def _imports_of(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            names.add(node.module)
    return names


def test_pipeline_modules_do_not_import_tasks():
    for name in PIPELINE_MODULES:
        imports = _imports_of(WORKER_DIR / name)
        assert "tasks" not in imports, f"{name} importa tasks: ciclo ricreato"


def test_pipeline_modules_expose_bind_ops():
    for name in PIPELINE_MODULES:
        tree = ast.parse((WORKER_DIR / name).read_text(encoding="utf-8"))
        funcs = {n.name for n in tree.body if isinstance(n, ast.FunctionDef)}
        assert "bind_ops" in funcs, f"{name} non definisce bind_ops"
