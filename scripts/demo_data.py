"""Dati demo sintetici per provare la UI SENZA OpenFOAM e per gli screenshot.

Crea un caso con STL, mesh GLB, risultati VTK (flusso potenziale analitico
attorno a una sfera), miniature e un log con residui. NON e' una simulazione.

Uso (da root repo, con le dipendenze di backend e worker, Redis attivo):
    DATA_ROOT=/tmp/demo xvfb-run -a python scripts/demo_data.py
    DATA_ROOT=/tmp/demo uvicorn app.main:app --app-dir backend
"""
import os, sys, json, shutil
os.environ.setdefault("DATA_ROOT", "/tmp/openfoam-webui-demo")
os.environ["REDIS_URL"] = "redis://localhost:6379/0"
shutil.rmtree(os.environ["DATA_ROOT"], ignore_errors=True)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "backend"))
sys.path.insert(0, os.path.join(ROOT, "worker"))
import numpy as np, pyvista as pv, trimesh
from fastapi.testclient import TestClient
from app.main import app
from app.config import settings
from mesh_export import export_mesh_preview
from thumbnails import render_thumbnails

c = TestClient(app)
cid = c.post("/api/cases/", json={"name": "Sfera in galleria del vento", "description": "Flusso esterno attorno a una sfera, k-ω SST", "solver": "simpleFoam"}).json()["id"]
d = settings.cases_root / cid
(d / "constant/triSurface").mkdir(parents=True, exist_ok=True)
(d / "postProcessing").mkdir(exist_ok=True)

# geometria
trimesh.creation.icosphere(subdivisions=3, radius=0.5).apply_translation([0, 0, 0]).export(str(d / "constant/triSurface/sfera.stl"))

# risultati: flusso potenziale attorno a sfera (uniforme + dipolo)
U0, a = 10.0, 0.5
g = pv.ImageData(dimensions=(71, 41, 41), spacing=(0.1, 0.1, 0.1), origin=(-2, -2, -2)).cast_to_unstructured_grid()
cc = np.asarray(g.cell_centers().points); r = np.linalg.norm(cc, axis=1)
n = cc / np.maximum(r, 1e-9)[:, None]
ex = np.array([1.0, 0, 0])
u = U0 * ex - (U0 * a**3 / (2 * r[:, None] ** 3)) * (3 * (n @ ex)[:, None] * n - ex)
p = 0.5 * (U0**2 - (u**2).sum(1))
inside = r < a
g.cell_data["U"] = u; g.cell_data["p"] = p
fluid = g.extract_cells(np.where(~inside)[0])
vd = d / "VTK/case_100"; vd.mkdir(parents=True)
fluid.save(str(vd / "internal.vtu"))
stats = export_mesh_preview(vd / "internal.vtu", d / "postProcessing/mesh_preview.glb")
render_thumbnails(d)

# report mesh + report finale
rep = {"points": fluid.n_points, "faces": fluid.n_cells * 3, "cells": fluid.n_cells, "max_non_orthogonality": 12.4, "max_skewness": 0.31,
       "max_aspect_ratio": 1.6, "mesh_type": "blockMesh", "generated_at": "2026-12-04T10:21:00Z", "mesh_valid": True, "mesh_ok": True, "preview": stats}
(d / "postProcessing/mesh_report.json").write_text(json.dumps(rep))
(d / "postProcessing/report.json").write_text(json.dumps({**rep, "solver": "simpleFoam", "processors": 4}))

# log con residui realistici
lines = ["$ simpleFoam", ""]
for it in range(1, 301):
    t = np.exp(-it / 60)
    lines += [f"Time = {it}", f"smoothSolver:  Solving for Ux, Initial residual = {0.8*t+1e-5:.6g}, Final residual = {1e-6:.3g}, No Iterations 2",
              f"smoothSolver:  Solving for Uy, Initial residual = {0.5*t+1e-5:.6g}, Final residual = {1e-6:.3g}, No Iterations 2",
              f"GAMG:  Solving for p, Initial residual = {0.9*np.exp(-it/45)+2e-5:.6g}, Final residual = {1e-3:.3g}, No Iterations 4",
              f"smoothSolver:  Solving for k, Initial residual = {0.3*np.exp(-it/80)+3e-5:.6g}, Final residual = {1e-6:.3g}, No Iterations 1"]
(d / "log.simpleFoam").write_text("\n".join(lines) + "\nEnd\n")

# una run completata registrata
from app.routers.jobs import record_run, celery_app
record_run(d, "demo-job-1", "run", 4)
celery_app.backend.store_result("demo-job-1", {"case_id": cid, "solver": "simpleFoam"}, "SUCCESS")
print(cid)
