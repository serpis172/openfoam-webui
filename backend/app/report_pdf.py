"""Report PDF minimale del caso (Fase 4.3).

Nessuna dipendenza in piu': un PDF 1.4 con testo Helvetica e pagine A4 si
scrive in poche decine di righe. Contiene nome, solver, mesh (celle e
qualita'), boundary condition, residui finali e Cd/Cl/Cm dell'ultima run.
Il testo non e' compresso, cosi' i test possono controllarlo.
"""

from __future__ import annotations

from datetime import datetime, timezone

MAX_CHARS = 95
LINES_PER_PAGE = 46


def _escape(text: str) -> str:
    # Caratteri non ASCII (gradi, accenti) fuori da WinAnsi: si sostituiscono.
    safe = text.encode("latin-1", "replace").decode("latin-1")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _wrap(line: str, width: int = MAX_CHARS) -> list[str]:
    if len(line) <= width:
        return [line]
    out = []
    while len(line) > width:
        cut = line.rfind(" ", 0, width)
        if cut <= 0:
            cut = width
        out.append(line[:cut])
        line = line[cut:].lstrip()
    if line:
        out.append(line)
    return out


def _format_number(value, digits: int = 6) -> str:
    if value is None:
        return "n/d"
    try:
        return f"{float(value):.{digits}g}"
    except (TypeError, ValueError):
        return str(value)


def build_case_report_pdf(
    *,
    case_id: str,
    meta: dict,
    config: dict,
    mesh_report: dict | None,
    run_report: dict | None,
    forces: dict | None,
    residuals: dict | None,
) -> bytes:
    lines: list[str] = []
    name = str(meta.get("name") or case_id)
    lines.append(f"OpenFOAM Web UI - Report caso {name} ({case_id})")
    lines.append(f"Generato: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}")
    lines.append("")

    physics = (config or {}).get("physics", {}) or {}
    mesh_cfg = (config or {}).get("mesh", {}) or {}
    lines.append("== Fisica ==")
    lines.append(f"Solver: {physics.get('solver', meta.get('solver', 'n/d'))}")
    lines.append(
        f"Fluido: {physics.get('fluid', 'n/d')}  rho={physics.get('rho', 'n/d')}  nu={physics.get('nu', 'n/d')}"
    )
    lines.append(
        f"Turbolenza: {physics.get('turbulence', 'n/d')}  modello laminare={physics.get('laminar', False)}"
    )
    velocity = physics.get("velocity") or []
    if isinstance(velocity, list):
        lines.append("Velocita: " + " ".join(str(v) for v in velocity))
    lines.append(
        f"Tempo finale: {physics.get('end_time', 'n/d')}  dt={physics.get('delta_t', 'n/d')}"
    )
    lines.append("")

    lines.append("== Mesh ==")
    lines.append(
        f"Tipo: {mesh_cfg.get('mesh_type', 'n/d')}  dimensione={mesh_cfg.get('dimension', '3d')}"
    )
    if mesh_cfg.get("cells"):
        lines.append("Celle richieste: " + " x ".join(str(c) for c in mesh_cfg.get("cells", [])))
    if mesh_report:
        lines.append(
            f"Celle mesh: {mesh_report.get('cells', 'n/d')}  punti: {mesh_report.get('points', 'n/d')}  facce: {mesh_report.get('faces', 'n/d')}"
        )
        lines.append(
            "Non-ortogonalita max: {no}  skewness max: {sk}  valida: {ok}".format(
                no=_format_number(mesh_report.get("max_non_orthogonality"), 4),
                sk=_format_number(mesh_report.get("max_skewness"), 4),
                ok=mesh_report.get("mesh_valid", mesh_report.get("mesh_ok", "n/d")),
            )
        )
    else:
        lines.append("Nessun mesh_report.json: mesh non ancora generata.")
    lines.append("")

    lines.append("== Boundary conditions ==")
    boundaries = (config or {}).get("boundaries") or []
    if boundaries:
        for bc in boundaries:
            lines.append(
                "- {name}: {ptype} U={ut} p={pt} T={tt} {tv}".format(
                    name=bc.get("name", "?"),
                    ptype=bc.get("patch_type", "patch"),
                    ut=bc.get("U_type", "?"),
                    pt=bc.get("p_type", "?"),
                    tt=bc.get("T_type", "zeroGradient"),
                    tv=_format_number(bc.get("T_value", 300), 5),
                )
            )
    else:
        lines.append("Nessuna boundary condition salvata.")
    lines.append("")

    lines.append("== Risultati ==")
    if residuals:
        lines.append(
            "Residui finali: "
            + ", ".join(
                f"{field}={_format_number(values[-1], 4)}"
                for field, values in residuals.items()
                if isinstance(values, list) and values
            )
        )
    if run_report:
        lines.append(
            f"Run: solver={run_report.get('solver', 'n/d')} processori={run_report.get('processors', 'n/d')} completata={run_report.get('completed_at', 'n/d')}"
        )
    ref = (forces or {}).get("reference") or {}
    if ref:
        lines.append(
            "Riferimenti forze: V={v} A={a} rho={r} corda={c}".format(
                v=_format_number(ref.get("velocity"), 5),
                a=_format_number(ref.get("area"), 5),
                r=_format_number(ref.get("rho"), 5),
                c=_format_number(ref.get("chord"), 5),
            )
        )
    if forces and forces.get("series"):
        last = forces["series"][-1]
        lines.append(
            "Ultimi coefficienti: Cd={cd}  Cl={cl}  Cm={cm}".format(
                cd=_format_number(last.get("cd"), 5),
                cl=_format_number(last.get("cl"), 5),
                cm=_format_number(last.get("cm"), 5),
            )
        )
        center = forces.get("center_of_pressure")
        if center:
            lines.append("Centro di pressione: " + " ".join(_format_number(v, 5) for v in center))
        lines.append(f"Campioni forze: {forces.get('samples', 0)}")
    else:
        lines.append("Nessuna serie di forze disponibile.")

    wrapped: list[str] = []
    for line in lines:
        wrapped.extend(_wrap(line))

    pages = [wrapped[i : i + LINES_PER_PAGE] for i in range(0, len(wrapped), LINES_PER_PAGE)] or [
        [""]
    ]
    return _render_pdf(pages)


def _render_pdf(pages: list[list[str]]) -> bytes:
    # Oggetti: 1 catalogo, 2 albero pagine, 3 font, poi per pagina: pagina + contenuto.
    objects: list[bytes] = []
    page_ids: list[int] = []
    content_start = 4
    page_count = len(pages)
    for i in range(page_count):
        page_ids.append(content_start + i * 2)
    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode())
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    for index, page_lines in enumerate(pages):
        content_id = content_start + index * 2 + 1
        stream_parts = ["BT", "/F1 10 Tf", "40 800 Td", "13 TL"]
        for line in page_lines:
            stream_parts.append(f"({_escape(line)}) Tj T*")
        stream_parts.append("ET")
        stream = "\n".join(stream_parts).encode("latin-1", "replace")
        objects.append(
            (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
                f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
            ).encode()
        )
        objects.append(
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode()
    out += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        out += f"{offset:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n"
    ).encode()
    return bytes(out)
