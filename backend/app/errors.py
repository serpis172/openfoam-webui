"""Errori API con codice stabile per il frontend.

Il client traduce ``code`` in IT/EN; ``detail``/``message`` resta il testo
italiano (compatibilità con client esistenti e test).
"""

from fastapi import HTTPException

# Testo (o prefisso) italiano -> codice stabile. Ordine = priorità.
_CODE_RULES: list[tuple[str, str]] = [
    ("Autenticazione richiesta", "auth.required"),
    ("Autenticazione non configurata", "auth.not_configured"),
    ("Account disattivato", "auth.disabled"),
    ("Sessione non più valida", "auth.session_revoked"),
    ("Utente o password non corretti", "auth.invalid_credentials"),
    ("Troppi tentativi di accesso", "auth.rate_limited"),
    ("Solo il proprietario", "case.forbidden_owner"),
    ("Solo un amministratore", "admin.required"),
    ("Solo gli amministratori", "admin.required"),
    ("Accesso negato a questo caso", "case.forbidden"),
    ("Accesso negato a questo job", "job.forbidden"),
    ("Caso non trovato", "case.not_found"),
    ("File non trovato", "file.not_found"),
    ("File troppo grande per l'editor", "file.too_large"),
    ("File troppo grande", "file.too_large"),
    ("Quota di archiviazione", "storage.quota_exceeded"),
    ("Richiesta cross-origin bloccata", "csrf.blocked"),
    ("config.json non valido", "config.invalid"),
    ("Utente già esistente", "user.exists"),
    ("Utente non trovato", "user.not_found"),
    ("Simulazione già in corso", "case.busy"),
    ("Numero massimo di casi", "case.max_reached"),
    ("Caso già esistente", "case.exists"),
    ("Caso clone già esistente", "case.exists"),
    ("Run non trovata", "run.not_found"),
    ("Run ancora in corso", "run.running"),
    ("Log non trovato", "log.not_found"),
    ("Troppi avvii di job", "job.rate_limited"),
    ("Configurazione mancante", "config.missing"),
    ("Percorso vuoto", "path.invalid"),
    ("Percorso non valido", "path.invalid"),
    ("Percorso assoluto non valido", "path.invalid"),
    ("Percorso fuori dalla radice", "path.invalid"),
    ("case_id non valido", "case.invalid_id"),
    ("case.json non", "file.readonly"),
    ("Non puoi cancellare la radice", "file.invalid_path"),
    ("Estensione geometria non consentita", "geometry.extension"),
    ("Upload di config.json non consentito", "config.readonly"),
    ("Richiesta troppo grande", "file.too_large"),
    ("Terminale disabilitato", "terminal.disabled"),
    ("Comando non consentito", "terminal.forbidden"),
    ("File STL non trovato", "geometry.not_found"),
    ("Nessuna geometria STL", "geometry.not_found"),
    ("Esportazione ", "export.not_found"),
]


def infer_code(detail: str | None) -> str:
    text = detail or ""
    for prefix, code in _CODE_RULES:
        if text.startswith(prefix):
            return code
    return "error"


class ApiError(HTTPException):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        params: dict | None = None,
        headers: dict | None = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=message, headers=headers)
        self.code = code
        self.message = message
        self.params = params or {}

    def payload(self) -> dict:
        return {
            "detail": self.message,
            "message": self.message,
            "code": self.code,
            "params": self.params,
        }


def error_payload(exc: HTTPException) -> dict:
    if isinstance(exc, ApiError):
        return exc.payload()
    detail = exc.detail
    if isinstance(detail, str):
        return {
            "detail": detail,
            "message": detail,
            "code": infer_code(detail),
            "params": {},
        }
    return {"detail": detail, "message": "", "code": "error", "params": {}}
