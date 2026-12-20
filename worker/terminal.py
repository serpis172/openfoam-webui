"""Comandi terminale allowlisted (split di tasks.py)."""

from constants import TERMINAL_ARGV

# Modulo ops iniettato da tasks.py (bind_ops): evita l'import circolare.
_ops = None


def bind_ops(module) -> None:
    global _ops
    _ops = module


# Stessa chiave di backend/app/constants.py::TERMINAL_ARGV (test di parità).
ALLOWED_TERMINAL_COMMANDS = TERMINAL_ARGV

# comandi di ispezione rapida: se durano piu' di 2 minuti qualcosa non va
TERMINAL_COMMAND_TIMEOUT_SECONDS = 120


def _run_terminal_command(self, case_id, command_name):
    job_id = self.request.id
    case_dir = _ops.CASE_ROOT / case_id
    args = ALLOWED_TERMINAL_COMMANDS[command_name]
    step_name = f"terminal-{command_name}"

    _ops.run_step(
        self,
        job_id,
        case_dir,
        step_name,
        args,
        timeout_seconds=TERMINAL_COMMAND_TIMEOUT_SECONDS,
    )

    log_path = case_dir / f"log.{step_name}"
    output = log_path.read_text(errors="ignore") if log_path.exists() else ""

    return {
        "status": "completed",
        "case_id": case_id,
        "command": command_name,
        "output": output,
    }
