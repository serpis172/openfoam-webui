"""Fase F del 15° ciclo: documentazione allineata al codice.

Verifica automaticamente i punti di accettazione F1–F5 di ROADMAP §15.7:
- F1: ogni rotta API reale compare in docs/it/API.md e docs/en/API.md, che
  citano /api/auth e gli errori strutturati;
- F2: le versioni in ARCHITECTURE IT/EN coincidono con Dockerfile e
  requirements; security e Celery sono documentati;
- F3: cfMesh ha una sola verità nei README (incluso nel pacchetto ESI,
  verificato in build e a runtime in CI) senza frasi contraddittorie;
- F4: ROADMAP sotto i 60 KB, con indice/stato e link agli archivi esistenti;
- F5: DEPLOY IT/EN coprono backup/ripristino users.json, rotazione API_KEY,
  revoca sessioni, rate limit dietro proxy, quote/cache/TTL.
"""

import os
import re
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app.main import app
from fastapi.routing import APIRoute
from starlette.routing import WebSocketRoute

ROOT = Path(__file__).resolve().parents[2]
PARAM = re.compile(r"\{[^}]+\}")


def normalize_params(text: str) -> str:
    return PARAM.sub("{}", text)


def api_routes() -> list[tuple[str, str]]:
    routes: list[tuple[str, str]] = []
    for route in app.routes:
        path = getattr(route, "path", "")
        if not path.startswith("/api/"):
            continue
        if isinstance(route, APIRoute):
            for method in sorted(route.methods):
                if method != "HEAD":
                    routes.append((method, normalize_params(path)))
        elif isinstance(route, WebSocketRoute):
            routes.append(("WS", normalize_params(path)))
    return routes


def doc_paths(text: str) -> set[str]:
    """Percorsi /api/... citati nel documento, con parametri normalizzati."""
    return {normalize_params(p) for p in re.findall(r"/api/[A-Za-z0-9_{}/.\-]+", text)}


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def requirement_version(path: str, package: str) -> str:
    text = read(path)
    match = re.search(rf"^{re.escape(package)}==([^\s#]+)", text, re.MULTILINE)
    assert match, f"{package} non trovato in {path}"
    return match.group(1)


# ------------------------------------------------------------------ F1: API


@pytest.mark.parametrize("doc", ["docs/it/API.md", "docs/en/API.md"])
def test_api_docs_cover_every_route(doc):
    routes = api_routes()
    assert routes, "nessuna rotta /api trovata"
    documented = doc_paths(read(doc))
    missing = sorted({f"{method} {path}" for method, path in routes if path not in documented})
    assert not missing, f"rotte mancanti in {doc}: {missing}"


@pytest.mark.parametrize("doc", ["docs/it/API.md", "docs/en/API.md"])
def test_api_docs_cover_auth_roles_errors_and_websocket(doc):
    text = read(doc)
    assert "/api/auth" in text
    for needle in (
        "/api/auth/mode",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/session",
        "/api/users/",
        "shared_with",
        "PATCH /api/cases/{id}",
        "/api/cases/{id}/patches",
        "/api/jobs/case/{id}/forces",
        "/api/jobs/case/{id}/compare",
        "/api/jobs/case/{id}/report/export",
        "/api/jobs/case/{case_id}/ws" if "{case_id}" in text else "/api/jobs/case/{id}/ws",
        "storage.quota_exceeded",
        "auth.session_revoked",
        "params",
        "WebSocket",
        "SSE",
    ):
        if "{case_id}" in needle and "{case_id}" not in text:
            continue
        assert needle in text, f"{needle!r} manca in {doc}"


# ------------------------------------------------------------------ F2: ARCHITECTURE


def expected_versions() -> list[str]:
    return [
        "python:3.12-slim",
        "node:26-slim",
        "ubuntu:26.04",
        "nvidia/cuda:13.5.0-devel-ubuntu22.04",
        f"vtk=={requirement_version('backend/requirements.txt', 'vtk')}",
        f"pyvista=={requirement_version('backend/requirements.txt', 'pyvista')}",
        f"foamlib=={requirement_version('backend/requirements.txt', 'foamlib')}",
        requirement_version("backend/requirements.txt", "fastapi"),
        requirement_version("backend/requirements.txt", "celery[redis]"),
        requirement_version("backend/requirements.txt", "redis"),
        requirement_version("backend/requirements.txt", "trimesh"),
        requirement_version("worker/requirements.txt", "trimesh"),
    ]


@pytest.mark.parametrize("doc", ["docs/it/ARCHITECTURE.md", "docs/en/ARCHITECTURE.md"])
def test_architecture_versions_match_real_files(doc):
    text = read(doc)
    for version in expected_versions():
        assert version in text, f"versione {version!r} mancante in {doc}"

    worker = read("worker/Dockerfile")
    assert "FROM ubuntu:26.04" in worker
    assert "vtk==" + requirement_version("backend/requirements.txt", "vtk") in read(
        "backend/requirements.txt"
    )


@pytest.mark.parametrize("doc", ["docs/it/ARCHITECTURE.md", "docs/en/ARCHITECTURE.md"])
def test_architecture_security_and_celery_map(doc):
    text = read(doc)
    for needle in (
        "users.json",
        "auth_version",
        "TRUSTED_PROXIES",
        "SESSION_COOKIE_SECURE",
        "CSRF",
        "shared_with",
        "foamlib",
        "task_acks_late",
        "worker_prefetch_multiplier",
        "lock:case",
        "queued_case_reservation",
        "RESULTS_CACHE_BUDGET_MB",
    ):
        assert needle in text, f"{needle!r} manca in {doc}"


# ------------------------------------------------------------------ F3: cfMesh

CFMESH_TRUTH = {
    "README.md": ("ships with the OpenFOAM ESI v2406 package", "cfmesh-runtime"),
    "docs/it/README.md": ("incluso nel pacchetto OpenFOAM ESI v2406", "cfmesh-runtime"),
    "docs/en/README.md": ("included in the OpenFOAM ESI v2406 package", "cfmesh-runtime"),
}
STALE_PHRASES = (
    "not in the worker image yet",
    "non in worker image yet",
    "non compila ancora cfMesh",
    "does not compile cfMesh yet",
    "does not build cfMesh yet",
    "non compila cfMesh",
    "compiled into the worker image",
    "built into the worker image",
    "compilato nell'immagine worker",
    "costruito nell'immagine worker",
    "compiles cfMesh",
    "builds cfMesh",
    "compila cfMesh",
    "Codeynamics",
    "cfMesh-Installation-v2406",
    "UI language is Italian",
    "The UI language is Italian",
    "solo in italiano",
    "python:3.15-slim",
    "OpenFOAM 2412",
    "not yet verified on a real run",
    "has not yet been verified on a real run",
    "non e' ancora stato verificato",
    "la prima verifica su una run reale e' ancora da fare",
    "the first real-run verification is still",
    "ofw_session",
    "non sono precompilate",
    "not pre-filled",
    "non ci sono selezioni nominate",
    "no named selections",
)


def test_cfmesh_single_truth_in_readmes():
    for path, needles in CFMESH_TRUTH.items():
        text = read(path)
        for needle in needles:
            assert needle in text, f"{needle!r} manca in {path}"
        if path == "README.md":
            assert "see `ROADMAP.md` |" not in text


@pytest.mark.parametrize(
    "doc",
    [
        "README.md",
        "SECURITY.md",
        "CHANGELOG.md",
        "docs/it/README.md",
        "docs/en/README.md",
        "docs/it/ARCHITECTURE.md",
        "docs/en/ARCHITECTURE.md",
        "docs/it/API.md",
        "docs/en/API.md",
        "docs/it/DEPLOY.md",
        "docs/en/DEPLOY.md",
        "docs/it/TUTORIAL.md",
        "docs/en/TUTORIAL.md",
    ],
)
def test_no_stale_or_contradictory_documentation(doc):
    text = read(doc)
    lowered = text.lower()
    for phrase in STALE_PHRASES:
        assert phrase.lower() not in lowered, f"frase obsoleta {phrase!r} in {doc}"


# ------------------------------------------------------------------ F4: ROADMAP


def test_roadmap_is_compact_and_links_archives():
    roadmap = ROOT / "ROADMAP.md"
    size = roadmap.stat().st_size
    assert size < 60_000, f"ROADMAP.md e' {size} byte (limite ~60 KB)"
    text = roadmap.read_text(encoding="utf-8")
    assert "## Indice" in text
    assert "## Stato attuale" in text
    assert "## Archivio dei cicli" in text
    assert "Fase F" in text and "completata (18/12/2026)" in text

    archives = sorted((ROOT / "docs" / "archive").glob("ROADMAP-*.md"))
    assert len(archives) >= 3
    assert any("1-10" in p.name for p in archives)
    assert any("15" in p.name for p in archives)
    for archive in archives:
        assert archive.name in text, f"{archive.name} non e' linkato in ROADMAP.md"
        assert archive.stat().st_size > 1000


def test_markdown_links_in_current_docs_point_to_existing_files():
    files = [
        ROOT / "README.md",
        ROOT / "SECURITY.md",
        ROOT / "CHANGELOG.md",
        *sorted((ROOT / "docs" / "it").glob("*.md")),
        *sorted((ROOT / "docs" / "en").glob("*.md")),
    ]
    link = re.compile(r"\]\(([^)\s]+\.md)(?:#[^)]*)?\)")
    broken: list[str] = []
    for file in files:
        for target in link.findall(file.read_text(encoding="utf-8")):
            if target.startswith(("http://", "https://")):
                continue
            resolved = (file.parent / target).resolve()
            if not resolved.exists():
                broken.append(f"{file.relative_to(ROOT)} -> {target}")
    assert not broken, f"link markdown rotti: {broken}"


def test_deprecated_root_stub_removed():
    assert not (ROOT / "ARCHITECTURE.md").exists()
    assert (ROOT / "docs/archive/MESHING_FIXES.md").exists()
    assert (ROOT / "docs/archive/AUDIT_PROMPTS.md").exists()
    assert not (ROOT / "MESHING_FIXES.md").exists()
    assert not (ROOT / "docs/AUDIT_PROMPTS.md").exists()


# ------------------------------------------------------------------ F5: DEPLOY


@pytest.mark.parametrize("doc", ["docs/it/DEPLOY.md", "docs/en/DEPLOY.md"])
def test_deploy_covers_backup_rotation_sessions_and_limits(doc):
    text = read(doc)
    for needle in (
        "users.json",
        "API_KEY",
        "TRUSTED_PROXIES",
        "SESSION_COOKIE_SECURE",
        "CSRF",
        "auth_version",
        "X-Forwarded-For",
        "MAX_CASE_STORAGE_MB",
        "RESULTS_CACHE_MAX_ENTRIES",
        "CASE_CLEANUP_INTERVAL_SECONDS",
        "scripts/backup.sh",
        "Ripristino" if doc.startswith("docs/it") else "Restore",
    ):
        assert needle in text, f"{needle!r} manca in {doc}"

    backup = read("scripts/backup.sh")
    assert "users.json" in backup
    assert "cases" in backup


def test_example_stl_in_docs_exists_and_is_a_closed_cube():
    files = [
        ROOT / "README.md",
        ROOT / "docs/it/README.md",
        ROOT / "docs/en/README.md",
        ROOT / "scripts/real_machine_check.py",
    ]
    refs: set[str] = set()
    for file in files:
        refs.update(re.findall(r"examples/[A-Za-z0-9_.-]+\.stl", file.read_text(encoding="utf-8")))
    assert refs, "nessun STL di esempio citato nei documenti"
    for ref in sorted(refs):
        assert (ROOT / ref).is_file(), f"STL di esempio mancante: {ref}"

    from app.stl_geometry import analyse_stl

    result = analyse_stl(ROOT / "examples/cubo.stl")
    assert result["triangles"] == 12
    assert result["closed"] is True
    assert result["volume"] == pytest.approx(1.0)
    assert result["orientation_outward"] is True


def test_real_machine_check_script_handles_structured_errors_and_crash_hints():
    script = read("scripts/real_machine_check.py")
    for needle in (
        "storage.quota_exceeded" if "storage.quota_exceeded" in script else "self.code",
        "crash_hints",
        "SIGSEGV",
        "mmap_rnd_bits",
        "describe_job_failure",
        "parser.error",
    ):
        assert needle in script
    # la configurazione di default dello script deve restare valida per il modello
    import importlib.util
    import sys

    from app.models import CaseConfig

    spec = importlib.util.spec_from_file_location(
        "real_machine_check", ROOT / "scripts/real_machine_check.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    try:
        spec.loader.exec_module(module)
        config = CaseConfig(**module.default_config("blockMesh", None, 2))
    finally:
        sys.modules.pop(spec.name, None)
    assert config.physics.solver == "simpleFoam"


def test_phase16_resources_observability_and_ci_are_documented():
    """16° ciclo: monitoraggio risorse, DB SQLite, heartbeat, log e Redis e2e."""
    for doc in ("docs/it/ARCHITECTURE.md", "docs/en/ARCHITECTURE.md"):
        text = read(doc)
        for needle in (
            "webui.db",
            "job_index",
            "DATABASE_ENABLED",
            "cleanup_old_cases",
            "heartbeat",
            "LOG_FORMAT=json",
            "request_id",
            "routers/jobs/",
        ):
            assert needle in text, f"{needle!r} manca in {doc}"

    for doc in ("docs/it/API.md", "docs/en/API.md"):
        text = read(doc)
        for needle in (
            "/api/meta/resources",
            "/api/cases/summary",
            "writable",
            "low_space",
            "4408",
            "ping",
            "pong",
        ):
            assert needle in text, f"{needle!r} manca in {doc}"

    for doc in ("docs/it/DEPLOY.md", "docs/en/DEPLOY.md"):
        text = read(doc)
        for needle in (
            "DATABASE_ENABLED",
            "DATABASE_PATH",
            "LOG_FORMAT",
            "MIN_FREE_MB",
            "writable",
            "low_space",
            "webui.db",
            "cleanup_old_cases",
            "check_auth_ws.py",
        ):
            assert needle in text, f"{needle!r} manca in {doc}"

    for doc in ("docs/it/README.md", "docs/en/README.md", "README.md"):
        text = read(doc)
        assert "/api/meta/resources" in text, f"monitoraggio risorse non citato in {doc}"
        assert "DATABASE_ENABLED" in text or "webui.db" in text, f"DB non citato in {doc}"

    ci = read(".github/workflows/ci.yml")
    for needle in (
        "redis:7-alpine",
        "REDIS_URL=redis://127.0.0.1:6379/0",
        "scripts/check_auth_ws.py",
    ):
        assert needle in ci, f"{needle!r} manca in ci.yml"
    assert "redis://127.0.0.1:6399/0" not in ci

    env = read(".env.example")
    for needle in (
        "DATABASE_ENABLED",
        "DATABASE_PATH",
        "LOG_FORMAT",
        "MIN_FREE_MB",
    ):
        assert needle in env, f"{needle!r} manca in .env.example"

    assert "webui.db" in read("scripts/backup.sh")
    script = read("scripts/check_auth_ws.py")
    for needle in (
        "/api/auth/login",
        "/api/auth/session",
        "/api/jobs/case/",
        "pong" if "pong" in script else "snapshot",
    ):
        assert needle in script

    roadmap = read("ROADMAP.md")
    assert len(roadmap.encode("utf-8")) < 60 * 1024
    assert "16.4 Esito del 16° ciclo" in roadmap
    assert "Fasi A, B e C completate" in roadmap


# ------------------------------------------------------------------ 17° ciclo


def test_phase17_docs_match_code_and_roadmap():
    """17° ciclo: cookie/store reali, niente sezioni duplicate, codici errore, ROADMAP."""
    for doc in ("docs/it/API.md", "docs/en/API.md"):
        text = read(doc)
        assert "ofweb_session" in text, f"cookie reale mancante in {doc}"
        assert "ofw_session" not in text, f"cookie sbagliato in {doc}"
        assert "`redis`" in text and "`memory`" in text, f"store sessioni mancante in {doc}"
        for code in (
            "case.busy",
            "case.max_reached",
            "config.missing",
            "file.invalid_path",
            "forces.invalid_reference",
            "geometry.extension",
            "job.rate_limited",
            "run.archive_unreadable",
            "template.invalid",
            "terminal.disabled",
        ):
            assert code in text, f"codice {code!r} mancante in {doc}"

    it_arch = read("docs/it/ARCHITECTURE.md")
    en_arch = read("docs/en/ARCHITECTURE.md")
    assert it_arch.count("### Persistenza dello stato") == 1
    assert en_arch.count("### State persistence") == 1
    assert "ofweb_session" in it_arch and "ofweb_session" in en_arch
    assert "redis" in it_arch and "memory" in it_arch
    for doc, needle in (
        ("docs/it/README.md", "Selezioni nominate"),
        ("docs/en/README.md", "Named patch selections"),
        ("docs/it/README.md", "precompilano solver"),
        ("docs/en/README.md", "preset solver"),
        ("docs/it/README.md", "ALLOWED_GEOMETRY_EXTENSIONS"),
        ("docs/en/README.md", "ALLOWED_GEOMETRY_EXTENSIONS"),
    ):
        assert needle in read(doc), f"{needle!r} manca in {doc}"

    roadmap = read("ROADMAP.md")
    assert "## 17° ciclo" in roadmap
    assert "17.1 Esito immediato" in roadmap
    assert "listFolder" in roadmap
    assert "ROADMAP-cycles-15.md" in roadmap


def test_api_only_endpoints_are_declared_and_dead_frontend_methods_removed():
    """Fase B2: ogni endpoint senza UI e' dichiarato API-only; i metodi morti
    projectsApi.validate e runsApi.report sono stati rimossi col loro test."""
    import re

    api_only = (
        "POST /api/cases/{id}/geometry/repair",
        "POST /api/cases/{id}/domain-suggestion",
        "GET /api/cases/{id}/patches",
        "POST /api/validation/{id}/validate",
        "GET /api/jobs/case/{id}/export/{kind}.csv",
        "GET /api/jobs/case/{id}/report",
        "/api/terminal/*",
    )
    for doc in ("docs/it/API.md", "docs/en/API.md"):
        text = read(doc)
        assert "API-only" in text, f"decisione API-only mancante in {doc}"
        for route in api_only:
            assert route in text, f"{route!r} mancante in {doc}"

    projects = read("frontend/src/api/projects.ts")
    runs = read("frontend/src/api/runs.ts")
    assert "validate" not in projects, "projectsApi.validate deve restare rimosso"
    assert re.search(r"^\s*report\s*:", runs, re.M) is None, "runsApi.report deve restare rimosso"


def test_phase17_e_final_docs_ci_lock_and_roadmap():
    """Fase E: docs IT/EN allineate a gate CI, lock e stato finale del ciclo;
    nessun workaround obsoleto del bug F1; ROADMAP con esito §17.6."""
    for doc in ("docs/it/README.md", "docs/en/README.md"):
        text = read(doc)
        assert "ruff format --check" in text, f"gate format mancante in {doc}"
        assert "mypy" in text, f"gate mypy mancante in {doc}"
        assert "requirements.lock" in text, f"lock mancante in {doc}"
        assert "Bug noto della chiave query" not in text, f"workaround F1 obsoleto in {doc}"
        assert "Known query-key bug" not in text, f"stale F1 workaround in {doc}"
    for doc in ("docs/it/ARCHITECTURE.md", "docs/en/ARCHITECTURE.md"):
        text = read(doc)
        assert "ruff format --check" in text, f"gate format mancante in {doc}"
        assert "mypy" in text, f"gate mypy mancante in {doc}"
        assert "requirements.lock" in text, f"lock mancante in {doc}"
    for doc in ("docs/it/DEPLOY.md", "docs/en/DEPLOY.md"):
        assert "requirements.lock" in read(doc), f"lock di build non documentato in {doc}"

    roadmap = read("ROADMAP.md")
    assert len(roadmap.encode("utf-8")) < 60 * 1024
    assert "Stato: Fasi A–E completate" in roadmap
    assert "17.6 Esito del 17° ciclo" in roadmap
    assert "Fase G" in roadmap and "D4" in roadmap
    assert roadmap.count("**Stato: completata (20/12/2026)") >= 5
    for phase in ("Fase A", "Fase B", "Fase C", "Fase D", "Fase E"):
        assert f"#### {phase}" in roadmap
    changelog = read("CHANGELOG.md")
    assert "17° ciclo" in changelog
    for phase in ("Fase A", "Fase B", "Fase C", "Fase D", "Fase E"):
        assert f"**{phase}" in changelog, f"{phase} mancante nel CHANGELOG"


def test_phase17_c_cleanup_patch_rules_and_comments():
    """Fase C: /api/meta espone patch_rules, pulizia TTL unica nel worker,
    commento Vite corretto e CASE_ROOT fuori da .env.example."""
    for doc in ("docs/it/API.md", "docs/en/API.md"):
        text = read(doc)
        assert "patch_rules" in text, f"patch_rules mancante in {doc}"
        assert "queued" in text or "accod" in text, f"pulizia accodata non documentata in {doc}"
        assert "/api/cases/cleanup" in text
    for doc in ("docs/it/ARCHITECTURE.md", "docs/en/ARCHITECTURE.md"):
        text = read(doc)
        assert "cleanup_old_cases" in text
        assert "accoda" in text or "queues" in text, f"pulizia manuale non accodata in {doc}"
    client_ts = read("frontend/src/api/client.ts")
    assert ":5173" in client_ts
    assert ":3000" not in client_ts
    assert "CASE_ROOT" not in read(".env.example")
