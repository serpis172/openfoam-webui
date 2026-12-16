#!/usr/bin/env python3
"""Benchmark OGL (Ginkgo) vs solver OpenFOAM standard su una macchina con GPU.

Non e' stato eseguito in questa VM (nessuna GPU / Docker): va lanciato sullo
stack avviato con ``docker compose -f docker-compose.yml -f docker-compose.gpu.yml
up -d --build``. Crea un caso semplice, esegue la stessa run con ciascun
executor (none = GAMG, omp, cuda/hip = GKOCG) e stampa il tempo di parete.

Uso:
    python scripts/gpu_benchmark.py --url http://localhost:8000 \\
        --user admin --password '...' --executors none,cuda --out bench.json
"""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar


class Client:
    def __init__(self, base_url: str, api_key: str | None = None):
        self.base = base_url.rstrip("/")
        self.api_key = api_key
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def request(self, method: str, path: str, body: dict | None = None, timeout: float = 120.0):
        data = json.dumps(body).encode() if body is not None else None
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["X-API-Key"] = self.api_key
        req = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        with self.opener.open(req, timeout=timeout) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else {}

    def login(self, username: str, password: str) -> None:
        self.request("POST", "/api/auth/login", {"username": username, "password": password})

    def wait_job(self, job_id: str, timeout: float) -> tuple[str, float]:
        started = time.monotonic()
        while time.monotonic() - started < timeout:
            status = self.request("GET", f"/api/jobs/{job_id}")
            state = status.get("state")
            if state in ("SUCCESS", "FAILURE", "REVOKED"):
                return state, time.monotonic() - started
            time.sleep(2.0)
        return "TIMEOUT", time.monotonic() - started


def base_config(executor: str) -> dict:
    zero = [0, 0, 0]
    return {
        "physics": {
            "solver": "simpleFoam",
            "fluid": "air",
            "nu": 1.5e-5,
            "rho": 1.225,
            "turbulence": "kOmegaSST",
            "laminar": False,
            "velocity": [10, 0, 0],
            "pressure": 0,
            "end_time": 200,
            "write_interval": 200,
            "delta_t": 1,
            "temperature": 300,
            "gravity": [0, 0, -9.81],
        },
        "mesh": {
            "mesh_type": "blockMesh",
            "dimension": "3d",
            "domain_min": [-1, -1, -1],
            "domain_max": [5, 1, 1],
            "cells": [80, 20, 20],
            "location_in_mesh": [-0.8, -0.8, 0.8],
            "processors": 1,
        },
        "boundaries": [
            {"name": "inlet", "patch_type": "patch", "U_type": "fixedValue", "U_value": [10, 0, 0], "p_type": "zeroGradient", "p_value": 0},
            {"name": "outlet", "patch_type": "patch", "U_type": "zeroGradient", "U_value": zero, "p_type": "fixedValue", "p_value": 0},
            {"name": "walls", "patch_type": "wall", "U_type": "noSlip", "U_value": zero, "p_type": "zeroGradient", "p_value": 0},
        ],
        "function_objects": [{"type": "forces", "name": "forces", "patches": ["walls"], "fields": [], "rho": 1.225, "origin": zero, "probe_locations": []}],
        "run": {"gpu_executor": executor, "clean_start": True, "vtk_all_times": False, "run_check_mesh": True},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://localhost:8000")
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--user", default=None)
    parser.add_argument("--password", default=None)
    parser.add_argument("--executors", default="none,omp,cuda")
    parser.add_argument("--timeout", type=float, default=3600.0)
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    client = Client(args.url, args.api_key)
    if args.user:
        client.login(args.user, args.password or "")

    case = client.request("POST", "/api/cases/", {"name": "GPU benchmark", "solver": "simpleFoam"})
    case_id = case["id"]
    results = []
    for executor in [e.strip() for e in args.executors.split(",") if e.strip()]:
        client.request("POST", f"/api/cases/{case_id}/config", base_config(executor))
        job = client.request("POST", "/api/jobs/run", {"case_id": case_id})
        state, elapsed = client.wait_job(job["job_id"], args.timeout)
        results.append({"executor": executor, "job_id": job["job_id"], "state": state, "seconds": round(elapsed, 3)})
        print(f"{executor:>6}: {state} in {elapsed:.1f} s")

    report = {"case_id": case_id, "results": results}
    if args.out:
        with open(args.out, "w") as fh:
            json.dump(report, fh, indent=2)
    baseline = next((r["seconds"] for r in results if r["executor"] == "none" and r["state"] == "SUCCESS"), None)
    for r in results:
        if baseline and r["state"] == "SUCCESS":
            print(f"{r['executor']:>6}: speedup x{baseline / r['seconds']:.2f}")
    return 0 if all(r["state"] in ("SUCCESS", "FAILURE", "REVOKED", "TIMEOUT") for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
