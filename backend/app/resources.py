"""Lettura delle risorse della macchina per il monitoraggio della Dashboard.

Tutto da /proc e /sys (nessuna dipendenza nuova): uso CPU totale e per core
con supporto multi CPU (ogni core sa a quale package appartiene), frequency,
temperatura e potenza quando esposte da hwmon/RAPL, RAM e swap, GPU NVIDIA
da nvidia-smi (se presente) e spazio disco. I valori non disponibili sono
``None``: la UI mostra "—" invece di inventare numeri.
"""

import glob
import shutil
import subprocess
import threading
import time
from pathlib import Path

from app.config import settings

_cpu_lock = threading.Lock()
_prev_cpu: dict[str, tuple[int, int]] | None = None
_prev_rapl: dict[str, tuple[int, float]] = {}


def _read_cpu_times() -> dict[str, tuple[int, int]]:
    """``cpuN -> (busy, total)`` da /proc/stat."""
    out: dict[str, tuple[int, int]] = {}
    try:
        text = Path("/proc/stat").read_text()
    except OSError:
        return out
    for line in text.splitlines():
        if not line.startswith("cpu"):
            continue
        parts = line.split()
        name = parts[0]
        if name != "cpu" and not name[3:].isdigit():
            continue
        try:
            values = [int(x) for x in parts[1:]]
        except ValueError:
            continue
        if len(values) < 4:
            continue
        idle = values[3] + (values[4] if len(values) > 4 else 0)
        total = sum(values[:8])
        out[name] = (total - idle, total)
    return out


def cpu_percentages(now: dict[str, tuple[int, int]] | None = None) -> dict[str, float]:
    """Percentuale di utilizzo per cpu e totale fra due letture.

    La prima chiamata fissa il campione e risponde 0: serve una seconda
    lettura (il polling della UI e' ogni 5 s) per un valore reale.
    """
    global _prev_cpu
    current = now if now is not None else _read_cpu_times()
    with _cpu_lock:
        previous, _prev_cpu = _prev_cpu, current
    result: dict[str, float] = {}
    if not previous:
        return result
    for name, (busy, total) in current.items():
        if name not in previous:
            continue
        p_busy, p_total = previous[name]
        d_total = total - p_total
        d_busy = busy - p_busy
        if d_total <= 0:
            result[name] = 0.0
        else:
            result[name] = round(max(0.0, min(100.0, 100.0 * d_busy / d_total)), 1)
    return result


def _read_text(path: str) -> str | None:
    try:
        return Path(path).read_text().strip()
    except OSError:
        return None


def cpu_topology() -> dict[int, int]:
    """``core index -> physical package id`` da /sys/devices/system/cpu."""
    packages: dict[int, int] = {}
    for cpu_dir in sorted(glob.glob("/sys/devices/system/cpu/cpu[0-9]*")):
        name = Path(cpu_dir).name
        if not name[3:].isdigit():
            continue
        index = int(name[3:])
        pkg = _read_text(f"{cpu_dir}/topology/physical_package_id")
        try:
            package = int(pkg) if pkg is not None else 0
        except ValueError:
            package = 0
        packages[index] = package if package >= 0 else 0
    return packages


def _hwmon_sensors() -> dict[str, float]:
    """Temperature (°C) e potenze (W) esposte da /sys/class/hwmon."""
    sensors: dict[str, float] = {}
    for hw in sorted(glob.glob("/sys/class/hwmon/hwmon*")):
        chip = _read_text(f"{hw}/name") or Path(hw).name
        for temp_input in sorted(glob.glob(f"{hw}/temp*_input")):
            suffix = Path(temp_input).name[len("temp") : -len("_input")]
            label = _read_text(f"{hw}/temp{suffix}_label") or chip
            raw = _read_text(temp_input)
            if raw is None:
                continue
            try:
                value = float(raw) / 1000.0
            except ValueError:
                continue
            key = f"{chip}:{label}"
            # piu' sonde con lo stesso nome (es. coretemp): tieni la piu' calda
            sensors[key] = max(sensors.get(key, value), value)
        for power_input in sorted(glob.glob(f"{hw}/power*_average")):
            suffix = Path(power_input).name[len("power") : -len("_average")]
            label = _read_text(f"{hw}/power{suffix}_label") or chip
            raw = _read_text(power_input)
            if raw is None:
                continue
            try:
                value = float(raw) / 1_000_000.0  # microwatt -> W
            except ValueError:
                continue
            sensors[f"{chip}:{label}"] = value
    return sensors


def rapl_power_watts() -> dict[str, float]:
    """Potenza CPU da RAPL (delta energy_uj / delta t), se disponibile."""
    out: dict[str, float] = {}
    now = time.monotonic()
    for energy_path in sorted(glob.glob("/sys/class/powercap/intel-rapl*/energy_uj")):
        domain_dir = str(Path(energy_path).parent)
        name = _read_text(f"{domain_dir}/name") or Path(domain_dir).name
        raw = _read_text(energy_path)
        if raw is None:
            continue
        try:
            energy = int(raw)
        except ValueError:
            continue
        prev = _prev_rapl.get(domain_dir)
        _prev_rapl[domain_dir] = (energy, now)
        if prev is None:
            continue
        d_energy = energy - prev[0]
        d_time = now - prev[1]
        if d_energy < 0:  # wrap-around del contatore
            max_raw = _read_text(f"{domain_dir}/max_energy_range_uj")
            try:
                d_energy += int(max_raw or 0)
            except ValueError:
                continue
        if d_time > 0:
            out[name] = round(d_energy / 1_000_000.0 / d_time, 1)
    return out


def _temperature_for(sensors: dict[str, float], patterns: tuple[str, ...]) -> float | None:
    values = []
    for key, value in sensors.items():
        lowered = key.lower()
        if any(p in lowered for p in patterns):
            values.append(value)
    return round(max(values), 1) if values else None


def read_memory() -> dict:
    info: dict[str, int] = {}
    try:
        text = Path("/proc/meminfo").read_text()
    except OSError:
        return {"total_mb": None, "used_mb": None, "percent": None}
    for line in text.splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if parts and parts[0].isdigit():
            info[key] = int(parts[0])  # kB
    total_kb = info.get("MemTotal", 0)
    available_kb = info.get("MemAvailable")
    if available_kb is None:
        available_kb = info.get("MemFree", 0) + info.get("Cached", 0) + info.get("Buffers", 0)
    used_kb = max(0, total_kb - available_kb)
    swap_total = info.get("SwapTotal", 0)
    swap_free = info.get("SwapFree", 0)
    swap_used = max(0, swap_total - swap_free)
    return {
        "total_mb": round(total_kb / 1024),
        "used_mb": round(used_kb / 1024),
        "available_mb": round(available_kb / 1024),
        "percent": round(100.0 * used_kb / total_kb, 1) if total_kb else None,
        "swap_total_mb": round(swap_total / 1024),
        "swap_used_mb": round(swap_used / 1024),
        "swap_percent": round(100.0 * swap_used / swap_total, 1) if swap_total else None,
    }


def _read_gpu_nvidia() -> list[dict]:
    query = (
        "index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit"
    )
    exe = shutil.which("nvidia-smi")
    if not exe:
        return []
    try:
        proc = subprocess.run(
            [exe, f"--query-gpu={query}", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=3,
        )
    except (OSError, subprocess.SubprocessError):
        return []
    if proc.returncode != 0:
        return []

    def num(value: str) -> float | None:
        try:
            return round(float(value.strip()), 1)
        except ValueError:
            return None

    gpus = []
    for line in proc.stdout.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 8:
            continue
        gpus.append(
            {
                "index": int(parts[0]) if parts[0].isdigit() else len(gpus),
                "name": parts[1],
                "kind": "nvidia",
                "utilization_percent": num(parts[2]),
                "memory_used_mb": num(parts[3]),
                "memory_total_mb": num(parts[4]),
                "temperature_c": num(parts[5]),
                "power_w": num(parts[6]),
                "power_limit_w": num(parts[7]),
            }
        )
    return gpus


def _read_gpu_amd() -> list[dict]:
    """GPU AMD (amdgpu) da /sys/class/drm: uso, VRAM e temperatura."""
    gpus = []
    for card in sorted(glob.glob("/sys/class/drm/card[0-9]*/device")):
        if not Path(card, "gpu_busy_percent").exists():
            continue
        percent = _read_text(f"{card}/gpu_busy_percent")
        used = _read_text(f"{card}/mem_info_vram_used")
        total = _read_text(f"{card}/mem_info_vram_total")
        temp = None
        for hw in glob.glob(f"{card}/hwmon/hwmon*"):
            raw = _read_text(f"{hw}/temp1_input")
            if raw is not None:
                try:
                    temp = float(raw) / 1000.0
                except ValueError:
                    pass
        gpus.append(
            {
                "index": len(gpus),
                "name": _read_text(f"{card}/product_name") or "AMD GPU",
                "kind": "amd",
                "utilization_percent": float(percent)
                if percent and percent.replace(".", "").isdigit()
                else None,
                "memory_used_mb": round(int(used) / (1024 * 1024), 1)
                if used and used.isdigit()
                else None,
                "memory_total_mb": round(int(total) / (1024 * 1024), 1)
                if total and total.isdigit()
                else None,
                "temperature_c": round(temp, 1) if temp is not None else None,
                "power_w": None,
                "power_limit_w": None,
            }
        )
    return gpus


def read_gpus() -> list[dict]:
    return _read_gpu_nvidia() + _read_gpu_amd()


def read_disk() -> dict | None:
    try:
        usage = shutil.disk_usage(settings.data_root)
    except OSError:
        return None
    return {
        "path": str(settings.data_root),
        "total_mb": int(usage.total / (1024 * 1024)),
        "used_mb": int(usage.used / (1024 * 1024)),
        "free_mb": int(usage.free / (1024 * 1024)),
        "used_percent": round(100 * usage.used / usage.total, 1) if usage.total else 0,
    }


def snapshot() -> dict:
    """Fotografia delle risorse: CPU (core e package), RAM, GPU, disco."""
    sensors = _hwmon_sensors()
    rapl = rapl_power_watts()
    times = _read_cpu_times()
    percentages = cpu_percentages(times)
    topology = cpu_topology()

    core_ids = sorted(
        {int(name[3:]) for name in times if name != "cpu" and name[3:].isdigit()} | set(topology)
    )
    packages: dict[int, dict] = {}
    cores = []
    for core_id in core_ids:
        pkg = topology.get(core_id, 0)
        pct = percentages.get(f"cpu{core_id}")
        core = {"id": core_id, "package": pkg, "percent": pct}
        cores.append(core)
        package = packages.setdefault(pkg, {"id": pkg, "percent": None, "cores": []})
        package["cores"].append(core)

    # temperatura/potenza per package da coretemp / RAPL (indice = numero package)
    for pkg_id, package in packages.items():
        temp = _temperature_for(sensors, (f"package id {pkg_id}", f"package-{pkg_id}"))
        if temp is None and len(packages) == 1:
            temp = _temperature_for(sensors, ("package", "tctl", "tdie", "cpu"))
        power = rapl.get(f"package-{pkg_id}")
        if power is None and len(packages) == 1:
            power = next((v for k, v in rapl.items() if "package" in k), None)
        package["temperature_c"] = temp
        package["power_w"] = power
        values = [c["percent"] for c in package["cores"] if c["percent"] is not None]
        package["percent"] = round(sum(values) / len(values), 1) if values else None
        package["core_count"] = len(package["cores"])

    memory = read_memory()
    memory["temperature_c"] = _temperature_for(sensors, ("dimm", "ram"))
    memory["power_w"] = None

    return {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "cpu": {
            "total_percent": percentages.get("cpu"),
            "physical_cpus": len(packages) if packages else 1,
            "core_count": len(cores),
            "cores": cores,
            "packages": list(packages.values()),
            "temperature_c": _temperature_for(sensors, ("package", "tctl", "tdie", "cpu")),
            "power_w": round(sum(rapl.values()), 1) if rapl else None,
        },
        "memory": memory,
        "gpus": read_gpus(),
        "disk": read_disk(),
    }
