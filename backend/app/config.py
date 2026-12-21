from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # "production" attiva i controlli di avvio in main.py (API_KEY e CORS).
    app_env: str = "development"

    data_root: Path = Path("/data")
    templates_dir: Path = Path("/app/templates")
    static_dir: Path = Path("/app/static")

    redis_url: str = "redis://redis:6379/0"

    # Database relazionale dei metadati (Fase B 16° ciclo): SQLite in
    # DATA_ROOT/webui.db. DATABASE_ENABLED=false torna al solo filesystem.
    database_enabled: bool = True
    database_path: str = ""
    # Log strutturato: "text" (default) oppure "json" (una riga JSON per log).
    log_format: str = "text"
    # Soglia di spazio libero (MB) sotto cui /api/health segnala low_space.
    min_free_mb: int = 1024

    max_upload_mb: int = 2048
    max_cases: int = 100
    # Quote di archiviazione (0 = illimitata). Per caso e per DATA_ROOT.
    max_case_storage_mb: int = 4096
    max_total_storage_mb: int = 0
    # Cache mesh dei risultati (E3): voci e budget di memoria.
    results_cache_max_entries: int = 4
    results_cache_budget_mb: int = 1024
    # Pulizia TTL periodica (E7): secondi tra un giro e l'altro, 0 disattiva.
    case_cleanup_interval_seconds: int = 3600
    job_timeout_seconds: int = 86400
    # Storico Celery nel result backend: quello che scade viene comunque
    # ricoperto dallo stato terminale persistito in case.json.
    result_expires_seconds: int = 7 * 86400
    # Tetto agli avvii di job per caso in un minuto: ferma un loop di
    # richieste che riempirebbe la coda Celery.
    job_rate_limit_per_minute: int = 10
    default_processors: int = 4
    # Pulizia automatica (Fase 4.4): i casi non aggiornati da piu' di
    # CASE_TTL_DAYS giorni vengono rimossi all'avvio. 0 disattiva.
    case_ttl_days: int = 30

    enable_terminal: bool = False
    # Controllo servizi dalla UI (restart/stop di tutti i container Compose):
    # richiede il socket Docker montato nell'API. Disattivo di default.
    webui_control_enabled: bool = False
    docker_socket: str = "/var/run/docker.sock"
    compose_project: str = "openfoam-webui"
    api_key: str = ""

    # Autenticazione a sessioni (cookie HttpOnly + sessione in Redis).
    # `auto` = attiva appena esiste una password configurata, cosi' chi non
    # la imposta non si ritrova chiuso fuori dopo un aggiornamento.
    auth_mode: str = "auto"  # auto | off | password
    auth_username: str = "admin"
    auth_password: str = ""
    auth_password_hash: str = ""
    session_ttl_hours: int = 12
    # Da attivare quando l'app gira in HTTPS: un cookie secure su http non
    # viene inviato dal browser e il login sembrerebbe rotto.
    session_cookie_secure: bool = False
    # Vuoto = nessun header CORS. La UI e' servita dalla stessa origine
    # dell'API (anche in dev, grazie al proxy di Vite), quindi il default
    # aperto non serviva a nulla.
    cors_origins: str = ""
    # IP o reti CIDR dei reverse proxy fidati, separati da virgola. Solo se
    # la connessione arriva da uno di questi si usa X-Forwarded-For per
    # l'IP reale del client (rate limit login e log).
    trusted_proxies: str = ""
    # Origini ammesse per le mutazioni anche se diverse da Host (es. UI su
    # un dominio separato servita dietro reverse proxy).
    csrf_enabled: bool = True
    allowed_geometry_extensions: str = ".stl,.obj,.vtk,.vtp"

    @property
    def cases_root(self) -> Path:
        return self.data_root / "cases"

    @property
    def allowed_geometry_ext_list(self) -> set[str]:
        return {
            ext.strip().lower()
            for ext in self.allowed_geometry_extensions.split(",")
            if ext.strip()
        }

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() in {"production", "prod"}

    @property
    def trusted_proxies_list(self) -> list[str]:
        return [p.strip() for p in self.trusted_proxies.split(",") if p.strip()]


settings = Settings()
settings.cases_root.mkdir(parents=True, exist_ok=True)
