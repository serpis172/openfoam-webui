#!/usr/bin/env python3
"""Verifica end-to-end dello stack su una macchina vera (Docker + OpenFOAM).

Perche' esiste: i test automatici di questo repo girano senza Docker, senza
OpenFOAM e senza Redis. Mesh reale, solver reale, permessi sui volumi e
contrassegni della UI si vedono solo su una macchina vera. Questo script fa
quei passi via HTTP, come farebbe il browser, e scrive un rapporto leggibile
con l'elenco dei problemi trovati.

Uso tipico, dopo `make build && make up`:

    python3 scripts/real_machine_check.py \
        --username admin --password "$AUTH_PASSWORD" \
        --stl examples/cubo.stl --mesh cfMesh

Se il login non e' attivo (AUTH_MODE=api_key o nessuna password) basta
`--api-key ...` oppure niente: lo script legge /api/auth/mode e si adegua.

Il rapporto finisce in reports/real-machine-<data>.md, con una tabella dei
controlli e i dettagli dei fallimenti (compresa la coda dei log dei
container, se `docker` e' disponibile).

Solo libreria standard: gira su qualunque macchina con Python 3.10+, senza
installare niente.
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import mimetypes
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

PASS, FAIL, SKIP = "PASS", "FAIL", "SKIP"


class CheckError(RuntimeError):
    """Un controllo e' fallito: il messaggio e' il dettaglio nel rapporto."""


class ApiError(CheckError):
    """Errore HTTP con il codice strutturato dell'API, se presente.

    L'API risponde con ``{detail, message, code, params}``: ``code`` e
    ``params`` dicono *cosa* non va (es. ``storage.quota_exceeded``) e quali
    valori sono coinvolti, mentre ``detail`` dipende dalla lingua. Lo script
    riporta tutti e tre nel rapporto.
    """

    def __init__(self, method: str, path: str, status: int, body: str):
        self.status = status
        self.body = body
        self.code: str | None = None
        self.params: dict | None = None
        detail = body.strip()
        errors_text = ""
        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            data = None
        if isinstance(data, dict):
            message = data.get("message") or data.get("detail") or body
            detail = str(message)
            if data.get("code"):
                self.code = str(data["code"])
                detail = f"[{self.code}] {detail}"
            if isinstance(data.get("params"), dict) and data["params"]:
                self.params = data["params"]
                detail += " " + json.dumps(self.params, ensure_ascii=False)
            errors = data.get("errors")
            if isinstance(errors, list) and errors:
                # errori di validazione FastAPI: elenca i campi in breve
                parts = []
                for item in errors[:6]:
                    if isinstance(item, dict):
                        loc = ".".join(str(x) for x in item.get("loc", []))
                        parts.append(f"{loc}: {item.get('msg', '')}".strip(": "))
                if parts:
                    errors_text = " | ".join(parts)
        detail = (detail or "(corpo vuoto)") + (f" ({errors_text})" if errors_text else "")
        super().__init__(f"{method} {path} -> HTTP {status}: {detail[:800]}")


@dataclass
class Result:
    name: str
    status: str
    detail: str = ""
    seconds: float = 0.0
    hints: list[str] = field(default_factory=list)


class Client:
    """Client HTTP minimo con cookie jar (sessione di login) e X-API-Key."""

    def __init__(self, base_url: str, api_key: str | None, timeout: float = 60.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def _headers(self, extra: dict[str, str] | None) -> dict[str, str]:
        headers = {"Accept": "application/json"}
        if self.api_key:
            headers["X-API-Key"] = self.api_key
        headers.update(extra or {})
        return headers

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body=None,
        data: bytes | None = None,
        headers: dict[str, str] | None = None,
        raw: bool = False,
    ):
        url = self.base_url + path
        body = None
        extra = dict(headers or {})
        if json_body is not None:
            body = json.dumps(json_body).encode()
            extra["Content-Type"] = "application/json"
        elif data is not None:
            body = data

        request = urllib.request.Request(
            url, data=body, headers=self._headers(extra), method=method
        )
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                payload = response.read()
                status = response.status
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            raise ApiError(method, path, exc.code, payload.decode("utf-8", "replace")) from None
        except urllib.error.URLError as exc:
            raise CheckError(
                f"{method} {path} non raggiungibile: {exc.reason}. "
                "Lo stack e' avviato? (make up, poi attendi che /api/health risponda)"
            ) from None

        if raw:
            return payload
        if not payload:
            return None if status != 200 else {}
        try:
            return json.loads(payload)
        except json.JSONDecodeError:
            return payload.decode("utf-8", "replace")

    def upload(self, path: str, file_path: Path):
        boundary = f"----openfoam-webui-{uuid.uuid4().hex}"
        mime = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        content = file_path.read_bytes()
        body = b"".join(
            [
                f"--{boundary}\r\n".encode(),
                (
                    f'Content-Disposition: form-data; name="file"; '
                    f'filename="{file_path.name}"\r\n'
                ).encode(),
                f"Content-Type: {mime}\r\n\r\n".encode(),
                content,
                f"\r\n--{boundary}--\r\n".encode(),
            ]
        )
        return self.request(
            "POST",
            path,
            data=body,
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )


def crash_hints(text: str) -> list[str]:
    """Suggerimenti mirati quando un processo OpenFOAM esce per segnale."""
    lowered = text.lower()
    if "sigsegv" not in lowered and "rc=-11" not in lowered and "codice -11" not in lowered:
        return []
    return [
        "Il processo e' terminato con SIGSEGV (-11) senza output: controlla "
        "che lo script che carica bashrc non passi parametri posizionali a "
        "`source`: etc/bashrc inoltra \"$@\" a config.sh/setup e con il percorso "
        "di bashrc in $1 richiama se stesso fino allo stack overflow.",
        "Se il wrapper e' corretto, l'altra causa frequente e' l'ASLR ad alta "
        "entropia del runner/host (vm.mmap_rnd_bits=32): prova "
        "`sudo sysctl -w vm.mmap_rnd_bits=28` oppure esegui con "
        "`setarch $(uname -m) -R <comando>`.",
        "Verifica anche le librerie: `source $OPENFOAM_BASHRC && ldd $(which blockMesh)` "
        "deve trovare tutte le dipendenze; un misto di MPI di sistema e MPI di "
        "OpenFOAM produce lo stesso crash.",
    ]


def job_log_tail(client: Client, case_id: str | None, lines: int = 40) -> str:
    """Coda dei log del caso, da allegare a un job fallito."""
    if not case_id:
        return ""
    try:
        data = client.request("GET", f"/api/jobs/case/{case_id}/logs?tail={lines}")
    except CheckError as exc:
        return f"(log del caso non recuperati: {exc})"
    if not isinstance(data, dict):
        return ""
    blocks = []
    for item in (data.get("logs") or [])[:3]:
        blocks.append(f"--- {item.get('name', '?')} ---\n" + "\n".join(item.get("tail") or []))
    return "\n".join(blocks)[-4000:]


def describe_job_failure(client: Client, case_id: str | None, final: dict) -> str:
    """Messaggio leggibile per un job non riuscito: stato, errore, coda log."""
    info = final.get("info")
    error = None
    if isinstance(info, dict):
        error = info.get("error") or info.get("message")
    if error is None:
        error = info
    if isinstance(error, str):
        text = error
    elif error is not None:
        text = json.dumps(error, ensure_ascii=False)
    else:
        text = "nessun dettaglio"
    message = f"job in stato {final.get('state')}: {text[:1200]}"
    tail = job_log_tail(client, case_id)
    if tail:
        message += f"\nLog del caso:\n{tail}"
    return message


def poll_job(client: Client, job_id: str, timeout: float, label: str, case_id: str | None = None) -> dict:
    """Aspetta la fine di un job Celery. Fallisce con la coda del log del
    worker, che e' quello che serve per capire *perche*' e' fallito."""
    deadline = time.time() + timeout
    last_state = "?"
    waiter = 0.0
    while time.time() < deadline:
        status = client.request("GET", f"/api/jobs/{job_id}")
        state = str(status.get("state", "?"))
        info = status.get("info") or {}
        if state != last_state:
            step = info.get("step") or "-"
            print(f"    {label}: {state} (step {step})", flush=True)
            last_state = state
        if state in ("SUCCESS", "FAILURE", "REVOKED"):
            return status
        if state == "RUNNING" and waiter == 0.0:
            print(f"    in attesa di {label} (max {int(timeout)} s)…", flush=True)
        waiter += 1
        time.sleep(3)
    raise CheckError(
        f"{label}: nessun esito entro {int(timeout)} s (ultimo stato: {last_state}, job {job_id})"
    )


def docker_logs(tail: int = 60) -> str:
    if shutil.which("docker") is None:
        return "docker non disponibile: log dei container non raccolti."
    try:
        proc = subprocess.run(
            ["docker", "compose", "logs", "--no-color", f"--tail={tail}", "api", "worker"],
            capture_output=True,
            text=True,
            timeout=60,
        )
    except (subprocess.SubprocessError, OSError) as exc:
        return f"docker compose logs fallito: {exc}"
    return (proc.stdout or "") + (proc.stderr or "")


def default_config(mesh_type: str, stl_name: str | None, processors: int) -> dict:
    """Config minima ma valida (vedi backend/app/models.py::CaseConfig)."""
    mesh: dict = {
        "mesh_type": mesh_type,
        "dimension": "3d",
        "domain_min": [-1.0, -1.0, -1.0],
        "domain_max": [3.0, 1.0, 1.0],
        "cells": [40, 20, 20],
        "location_in_mesh": [0.0, 0.0, 0.0],
        "surface_refinement": 2,
        "refinement_levels": 1,
        "layers": 2,
        "first_layer_thickness": 0.002,
        "growth_ratio": 1.2,
        "processors": processors,
        "stl_file": stl_name or "",
        "cfmesh_domain": "internal",
        "max_cell_size": 0.1,
        "min_cell_size": 0.01,
    }

    boundaries = [
        {"name": "inlet", "patch_type": "patch", "U_type": "fixedValue",
         "U_value": [10.0, 0.0, 0.0], "p_type": "zeroGradient"},
        {"name": "outlet", "patch_type": "patch", "U_type": "zeroGradient",
         "p_type": "fixedValue", "p_value": 0.0},
        {"name": "walls", "patch_type": "wall", "U_type": "noSlip",
         "p_type": "zeroGradient"},
    ]

    return {
        "physics": {
            "solver": "simpleFoam",
            "fluid": "air",
            "nu": 1.5e-05,
            "rho": 1.225,
            "turbulence": "kOmegaSST",
            "velocity": [10.0, 0.0, 0.0],
            "pressure": 0.0,
            "end_time": 200.0,
            "write_interval": 100.0,
            "delta_t": 1.0,
        },
        "mesh": mesh,
        "boundaries": boundaries,
        "function_objects": [
            {"type": "forces", "name": "forces", "patches": ["walls"],
             "fields": [], "rho": 1.225, "origin": [0.0, 0.0, 0.0],
             "probe_locations": []},
        ],
        "run": {"clean_start": True, "vtk_all_times": False, "run_check_mesh": True,
                "gpu_executor": "none"},
    }


def run_checks(args) -> list[Result]:
    client = Client(args.base_url, args.api_key, timeout=args.http_timeout)
    results: list[Result] = []
    state: dict = {}

    def check(name: str, fn, hints: list[str] | None = None):
        started = time.time()
        print(f"[{name}]", flush=True)
        try:
            detail = fn() or ""
            results.append(Result(name, PASS, str(detail), time.time() - started))
            print(f"    PASS {detail}", flush=True)
        except CheckError as exc:
            all_hints = list(hints or []) + crash_hints(str(exc))
            results.append(
                Result(name, FAIL, str(exc), time.time() - started, all_hints)
            )
            print(f"    FAIL {exc}", flush=True)
        except Exception as exc:  # noqa: BLE001 - uno script di diagnostica non si ferma
            all_hints = list(hints or []) + crash_hints(str(exc))
            results.append(
                Result(name, FAIL, f"{type(exc).__name__}: {exc}", time.time() - started, all_hints)
            )
            print(f"    FAIL {type(exc).__name__}: {exc}", flush=True)

    def health():
        data = client.request("GET", "/api/health")
        return f"versione {data.get('version', '?')}" if isinstance(data, dict) else str(data)

    check("1. API raggiungibile", health,
          ["Avvia lo stack: make up. Controlla `make logs` se non risponde."])

    def auth():
        mode = client.request("GET", "/api/auth/mode")
        if not mode.get("required"):
            return "login non richiesto"
        if not (args.username and args.password):
            raise CheckError(
                "login richiesto ma --username/--password non passati: "
                "gli altri controlli falliranno con 401"
            )
        client.request("POST", "/api/auth/login",
                       json_body={"username": args.username, "password": args.password})
        session = client.request("GET", "/api/auth/session")
        return f"login come {session.get('username', args.username)}" if isinstance(session, dict) else "login ok"

    check("2. Autenticazione", auth,
          ["Controlla AUTH_USERNAME/AUTH_PASSWORD nel .env e rifai `make up`."])

    def create_case():
        name = args.case_name or f"check-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        case = client.request("POST", "/api/cases/", json_body={
            "name": name, "solver": "simpleFoam", "description": "verifica automatica",
        })
        state["case_id"] = case["id"]
        state["case_name"] = name
        return f"caso {case['id']} ({name})"

    check("3. Creazione caso", create_case,
          ["POST /api/cases/: guarda il messaggio, di solito e' un 401 o un volume non scrivibile."])

    def save_config():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        stl_name = state.get("stl_name")
        config = default_config(args.mesh, stl_name, args.processors)
        client.request("POST", f"/api/cases/{state['case_id']}/config", json_body=config)
        return f"config salvata (mesh {args.mesh})"

    check("4. Salvataggio config", save_config,
          ["Un 422 qui elenca i campi non validi: e' un errore dello script o un vincolo nuovo del modello."])

    def patches():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        data = client.request("GET", f"/api/cases/{state['case_id']}/patches")
        names = data.get("patches", [])
        if not names:
            raise CheckError("nessun patch disponibile")
        return "patch: " + ", ".join(names)

    check("5. Patch disponibili", patches)

    def upload():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        stl = Path(args.stl).expanduser()
        if not stl.is_file():
            raise CheckError(f"file STL non trovato: {stl}")
        client.upload(
            f"/api/files/{state['case_id']}/upload/constant/triSurface/"
            f"{urllib.parse.quote(stl.name)}",
            stl,
        )
        state["stl_name"] = stl.name
        return f"{stl.name} caricato"

    check("6. Upload geometria", upload,
          ["Controlla MAX_UPLOAD_MB e che il volume casi sia scrivibile."])

    def mesh_job():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        job = client.request("POST", "/api/jobs/mesh", json_body={
            "case_id": state["case_id"], "processors": args.processors,
        })
        state["mesh_job"] = job["job_id"]
        final = poll_job(client, job["job_id"], args.mesh_timeout, "mesh", state["case_id"])
        if final["state"] != "SUCCESS":
            raise CheckError(describe_job_failure(client, state["case_id"], final))
        return f"job {job['job_id']} completato"

    check("7. Meshing", mesh_job,
          ["Apri Esecuzione -> Log, scegli log.checkMesh o log.cartesianMesh e cerca l'errore.",
           "cfMesh: il binario cartesianMesh e' compilato nell'immagine worker (worker/Dockerfile).",
           "Se il log e' vuoto e il job riporta rc=-11 (SIGSEGV), vedi i suggerimenti ASLR nel rapporto."])

    def mesh_report():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        data = client.request("GET", f"/api/jobs/case/{state['case_id']}/mesh-report")
        report = data.get("mesh_report") or {}
        cells = report.get("cells") or 0
        if not cells:
            raise CheckError(f"mesh senza celle: {json.dumps(report)[:600]}")
        if report.get("mesh_valid") is False:
            raise CheckError(
                "checkMesh segnala una mesh non valida: "
                + "; ".join(report.get("quality_issues") or [])
            )
        return f"{cells} celle, non-ortogonalita' {report.get('max_non_orthogonality', '?')}"

    check("8. Qualita' mesh", mesh_report,
          ["Se le celle sono 0, il dominio non interseca la geometria o locationInMesh e' dentro il solido."])

    if args.skip_run:
        for name in ("9. Solver", "10. Residui", "11. Cd/Cl/Cm e centro di pressione"):
            results.append(Result(name, SKIP, "--skip-run"))
        state["skip_run"] = True
    else:
        def solver():
            if "case_id" not in state:
                raise CheckError("nessun caso creato")
            job = client.request("POST", "/api/jobs/run", json_body={
                "case_id": state["case_id"], "processors": args.processors,
            })
            final = poll_job(client, job["job_id"], args.run_timeout, "solver", state["case_id"])
            if final["state"] != "SUCCESS":
                raise CheckError(describe_job_failure(client, state["case_id"], final))
            return f"job {job['job_id']} completato"

        check("9. Solver", solver,
              ["Guarda Restart → Esecuzione → Log → log.simpleFoam: le 60 righe prima dell'errore spiegano quasi sempre il problema.",
               "Errori tipici: patch mancante in 0/U, mesh non valida, memoria finita."])

        def residuals():
            if "case_id" not in state:
                raise CheckError("nessun caso creato")
            data = client.request("GET", f"/api/jobs/case/{state['case_id']}/residuals")
            residuals_data = data.get("residuals") or {}
            samples = sum(len(v) for v in residuals_data.values())
            if not samples:
                raise CheckError("nessun residuo parsato dal log del solver")
            return f"{samples} campioni su {len(residuals_data)} campi"

        check("10. Residui", residuals)

        def forces():
            if "case_id" not in state:
                raise CheckError("nessun caso creato")
            data = client.request("GET", f"/api/jobs/case/{state['case_id']}/forces")
            samples = data.get("samples") or 0
            if not samples:
                raise CheckError(
                    "nessun campione di forze: serve il function object `forces` "
                    "(postProcessing/forces/*/forces.dat)"
                )
            last = data["series"][-1]
            cp = data.get("center_of_pressure")
            if last.get("cd") is None:
                raise CheckError("Cd non calcolabile: velocita' o area di riferimento nulle")
            if cp is None:
                raise CheckError("centro di pressione nullo: forza risultante nulla")
            return (
                f"{samples} campioni, Cd={last['cd']:.4f} Cl={last['cl']:.4f} "
                f"Cm={last['cm']:.4f}, centro di pressione "
                f"({cp[0]:.4f}, {cp[1]:.4f}, {cp[2]:.4f})"
            )

        check("11. Cd/Cl/Cm e centro di pressione", forces,
              ["Se i campioni sono 0: la funzione forces non ha girato, o rho/CofR non sono coerenti col caso."])

    def logs():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        data = client.request("GET", f"/api/jobs/case/{state['case_id']}/logs", )
        files = data.get("logs") or []
        if not files:
            raise CheckError("nessun file log.* nel caso")
        first = files[0]["name"]
        searched = client.request(
            "GET",
            f"/api/jobs/case/{state['case_id']}/log/{urllib.parse.quote(first)}"
            "?q=error&tail=50",
        )
        return (
            f"{len(files)} file, ricerca su {first}: "
            f"{searched.get('matches', 0)} righe con 'error'"
        )

    check("12. Log e ricerca nei log", logs)

    def download_all():
        if "case_id" not in state:
            raise CheckError("nessun caso creato")
        payload = client.request("GET", f"/api/files/{state['case_id']}/download-all", raw=True)
        if len(payload) < 200:
            raise CheckError(f"archivio troppo piccolo: {len(payload)} byte")
        return f"archivio di {len(payload) / 1024:.0f} kB"

    check("13. Download archivio caso", download_all)

    if args.cleanup and "case_id" in state:
        def cleanup_case():
            client.request("DELETE", f"/api/cases/{state['case_id']}")
            return "caso eliminato"

        check("14. Pulizia caso", cleanup_case)
    elif "case_id" in state:
        results.append(
            Result("14. Pulizia caso", SKIP,
                   f"caso {state['case_id']} lasciato per ispezione (usa --cleanup)")
        )

    return results


def write_report(results: list[Result], args, started: datetime, duration: float) -> Path:
    reports_dir = Path(args.report_dir).expanduser()
    reports_dir.mkdir(parents=True, exist_ok=True)
    stamp = started.strftime("%Y%m%d-%H%M%S")
    path = reports_dir / f"real-machine-{stamp}.md"

    failed = [r for r in results if r.status == FAIL]
    skipped = [r for r in results if r.status == SKIP]

    lines = [
        f"# Verifica su macchina vera — {started.strftime('%Y-%m-%d %H:%M:%S')} UTC",
        "",
        f"- URL: `{args.base_url}`",
        f"- Meshatore: `{args.mesh}`, processori: {args.processors}",
        f"- STL: `{args.stl or 'nessuno'}`",
        f"- Rail locale: `{sys.platform}` · Python {sys.version.split()[0]}",
        f"- Durata: {duration / 60:.1f} min",
        f"- Esito: **{len(results) - len(failed) - len(skipped)} passati, "
        f"{len(failed)} falliti, {len(skipped)} saltati**",
        "",
        "## Controlli",
        "",
        "| # | Controllo | Esito | Secondi | Dettaglio |",
        "|---|-----------|-------|---------|-----------|",
    ]
    for index, result in enumerate(results, start=1):
        detail = result.detail.replace("|", "\\|").replace("\n", " ")[:400]
        lines.append(
            f"| {index} | {result.name} | {result.status} | {result.seconds:.1f} | {detail} |"
        )

    if failed:
        lines += ["", "## Problemi trovati", ""]
        for result in failed:
            lines.append(f"### {result.name}")
            lines.append("")
            lines.append("```")
            lines.append(result.detail[:4000])
            lines.append("```")
            for hint in result.hints:
                lines.append(f"- {hint}")
            lines.append("")

        logs = docker_logs()
        lines += [
            "## Log dei container (ultime righe)",
            "",
            "```",
            logs[-12000:] or "(nessun log)",
            "```",
            "",
        ]

    if skipped:
        lines += ["## Controlli saltati", ""]
        for result in skipped:
            lines.append(f"- {result.name}: {result.detail}")
        lines.append("")

    lines += [
        "## Come ripetere",
        "",
        "```",
        "make build && make up",
        "python3 scripts/real_machine_check.py "
        f"--mesh {args.mesh}" + (f" --stl {args.stl}" if args.stl else ""),
        "```",
        "",
    ]

    path.write_text("\n".join(lines))
    return path


def load_dotenv(path: Path) -> None:
    """.env del progetto: AUTH_USERNAME/AUTH_PASSWORD senza doverli ripetere
    a mano sulla riga di comando."""
    if not path.is_file():
        return
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base-url", default=os.getenv("CHECK_BASE_URL", "http://localhost:8000"))
    parser.add_argument("--api-key", default=os.getenv("API_KEY"))
    parser.add_argument("--username", default=os.getenv("AUTH_USERNAME"))
    parser.add_argument("--password", default=os.getenv("AUTH_PASSWORD"))
    parser.add_argument("--mesh", choices=["blockMesh", "snappyHexMesh", "cfMesh"], default="cfMesh")
    parser.add_argument("--stl", help="file STL da caricare (serve a snappyHexMesh e cfMesh)")
    parser.add_argument("--processors", type=int, default=2)
    parser.add_argument("--case-name", default=None)
    parser.add_argument("--mesh-timeout", type=float, default=1800.0)
    parser.add_argument("--run-timeout", type=float, default=3600.0)
    parser.add_argument("--http-timeout", type=float, default=60.0)
    parser.add_argument("--report-dir", default="reports")
    parser.add_argument("--skip-run", action="store_true", help="solo mesh, niente solver")
    parser.add_argument("--cleanup", action="store_true", help="elimina il caso alla fine")
    args = parser.parse_args()

    load_dotenv(Path(".env"))
    # il .env puo' aver riempito i valori dopo il parse: li si rilegge
    if not args.username:
        args.username = os.getenv("AUTH_USERNAME")
    if not args.password:
        args.password = os.getenv("AUTH_PASSWORD")
    if not args.api_key:
        args.api_key = os.getenv("API_KEY")
    if args.mesh in ("snappyHexMesh", "cfMesh") and not args.stl:
        parser.error(
            f"{args.mesh} richiede una geometria: passa --stl file.stl "
            "(oppure usa --mesh blockMesh e un controllo base senza STL)."
        )

    started = datetime.now(timezone.utc)
    print(f"Verifica su {args.base_url} (mesh {args.mesh})", flush=True)
    began = time.time()
    results = run_checks(args)
    duration = time.time() - began

    report = write_report(results, args, started, duration)
    failed = [r for r in results if r.status == FAIL]

    print()
    print(f"Rapporto: {report}")
    if failed:
        print(f"{len(failed)} controlli falliti:")
        for result in failed:
            print(f"  - {result.name}: {result.detail.splitlines()[0][:200]}")
        return 1
    print("Tutti i controlli eseguiti sono passati.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
