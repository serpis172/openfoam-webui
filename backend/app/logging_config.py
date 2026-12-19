"""Logging strutturato: testo (default) oppure una riga JSON per log.

Con ``LOG_FORMAT=json`` ogni riga e' un oggetto JSON con timestamp, level,
logger, message, request_id (se dentro una richiesta HTTP) e i campi extra
passati con ``extra=`` (per esempio case_id / job_id). Il formato testuale
resta il default, cosi' i log esistenti e i test non cambiano.

``request_id`` sta in un ContextVar impostato dal middleware di main.py:
ogni log emesso mentre serve una richiesta lo porta con se', senza doverlo
passare a mano.
"""

import contextvars
import json
import logging
import sys
import time

request_id_var: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "request_id", default=None
)

# Attributi standard di LogRecord: tutto il resto e' un campo extra.
_STANDARD = set(
    logging.LogRecord("", 0, "", 0, "", (), None).__dict__.keys()
) | {"message", "asctime", "taskName"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
            + f".{int(record.msecs):03d}Z",
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = getattr(record, "request_id", None) or request_id_var.get()
        if request_id:
            entry["request_id"] = request_id
        for key, value in record.__dict__.items():
            if key in _STANDARD or key.startswith("_") or key in entry:
                continue
            if isinstance(value, (str, int, float, bool)) or value is None:
                entry[key] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging(log_format: str | None = None) -> None:
    """Configura il root logger: ``json`` o testo (default)."""
    fmt = (log_format or "text").strip().lower()
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    handler = logging.StreamHandler(sys.stderr)
    if fmt == "json":
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
        )
    root.handlers = [handler]
