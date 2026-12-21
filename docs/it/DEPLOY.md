# Deploy in produzione

> 🇬🇧 [English version](../en/DEPLOY.md) · [Manuale](README.md) · [Tutorial](TUTORIAL.md) · [Architettura](ARCHITECTURE.md) · [API](API.md) · [Sicurezza](../../SECURITY.md) · [Changelog](../../CHANGELOG.md)

Guida per un server Linux con Docker e un reverse proxy con TLS. Per l'uso
locale vedi il [manuale](README.md).

```mermaid
flowchart TB
  U[Utente<br/>browser] -- HTTPS --> P[Reverse proxy TLS<br/>Caddy · nginx · Traefik]
  P -- HTTP :8000 --> A[api<br/>FastAPI + frontend statico]
  subgraph compose[Rete Docker privata]
    A -- REST / WebSocket --> R[(redis<br/>redis:7-alpine)]
    R -- task Celery --> W[worker<br/>-B · --concurrency=2]
    W -- eventi Pub/Sub --> R
    A <-- /data --> V[(volume cases<br/>casi · users.json · webui.db)]
    W <-- /data --> V
    A -. socket Docker (WEBUI_CONTROL_ENABLED) .-> D[Docker Engine]
  end
```

## Indice

1. [Requisiti](#1-requisiti)
2. [Configurazione](#2-configurazione)
3. [Avvio](#3-avvio)
4. [Reverse proxy con TLS](#4-reverse-proxy-con-tls)
5. [Backup e ripristino](#5-backup-e-ripristino)
6. [Rotazione delle credenziali e revoca delle sessioni](#6-rotazione-delle-credenziali-e-revoca-delle-sessioni)
7. [Quote, cache e pulizia](#7-quote-cache-e-pulizia)
8. [Aggiornamento](#8-aggiornamento)
9. [Controlli di sicurezza e limiti noti](#9-controlli-di-sicurezza-e-limiti-noti)
10. [Diagnostica rapida](#10-diagnostica-rapida)

## 1. Requisiti

- Docker Engine 24+ con il plugin Compose.
- Un nome DNS che punta al server.
- Almeno 4 CPU, 16 GB di RAM e 50 GB di disco: i job OpenFOAM usano CPU e disco
  in modo intenso.
- Un reverse proxy con TLS (Caddy, nginx, Traefik).

## 2. Configurazione

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
```

Variabili importanti in `.env`:

| Variabile | Valore in produzione | Perché |
|---|---|---|
| `APP_ENV` | `production` | Attiva i controlli di avvio, chiude `/docs` e `/openapi.json`, aggiunge HSTS. |
| `API_KEY` | `openssl rand -hex 32` | Chiave per script e CI. Obbligatoria in produzione. Non finisce nel bundle JS. |
| `REDIS_PASSWORD` | stringa alfanumerica lunga | Deriva `REDIS_URL` in compose; non deve contenere caratteri da codificare in URL. |
| `AUTH_PASSWORD` (o `AUTH_PASSWORD_HASH`) | password admin robusta | Primo account amministratore; altri utenti si creano da Impostazioni → Utenti. |
| `CORS_ORIGINS` | la sola origine pubblica, es. `https://cfd.example.com` | `*` è rifiutato in produzione. Vuoto = nessun CORS (la UI è servita dalla stessa origine). |
| `SESSION_COOKIE_SECURE` | `true` | Cookie di sessione solo su HTTPS. Con `false` l'API logga un avviso all'avvio. |
| `TRUSTED_PROXIES` | IP o CIDR del reverse proxy, es. `172.18.0.2` | Solo da questi indirizzi l'API accetta `X-Forwarded-For` per l'IP reale nel rate limit del login. |
| `CSRF_ENABLED` | `true` | Controllo `Origin`/`Sec-Fetch-Site` e token doppio sulle richieste mutanti. |
| `DATA_ROOT` | `/data` (volume) | Casi, `users.json`, report e `webui.db` (SQLite). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / vuoto (`DATA_ROOT/webui.db`) | Indice SQLite di casi/run; `false` torna al solo `case.json`. |
| `LOG_FORMAT` | `text` | `json` produce una riga JSON per log con `request_id` (utile per raccoglitori di log). |
| `MIN_FREE_MB` | `1024` | Sotto questo spazio libero `/api/health` segnala `disk.low_space`. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | es. `4096` / `0` (illimitato) o valore del disco | Quote di archiviazione; oltre la quota l'upload risponde **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | Cache LRU delle mesh VTK nell'API: limita la memoria usata dai risultati. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Pulizia automatica dei casi vecchi nel beat del worker e intervallo tra i giri (0 = disattivata; l'API accoda il task per la pulizia manuale). |
| `ENABLE_TERMINAL` | `false` | Terminale con whitelist, spento salvo necessità. Nessuna UI lo usa. |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Estensioni geometriche ammesse per upload e riparazione. |
| `WEBUI_CONTROL_ENABLED` | `true` | Monta il socket Docker nell'API per i pulsanti **Riavvia WebUI** / **Arresta WebUI** in Impostazioni (solo admin). `false` disabilita il controllo: usa `./scripts/webui.sh`. Il socket Docker equivale a privilegi di root sull'host. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Limite del singolo file (**413**) e numero massimo di casi. |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` / `DEFAULT_PROCESSORS` | `86400` / `10` / `4` | Timeout job, avvii massimi per caso al minuto (**429**) e processori MPI predefiniti. |

`CASE_ROOT` (default `/data/cases`) è usato solo dal worker ed è derivato in `docker-compose.yml` da `DATA_ROOT`: non è un'impostazione dell'API.

Con `APP_ENV=production` l'API **non parte** se `API_KEY` è vuota, se non esiste
nessuna credenziale utente o se `CORS_ORIGINS` contiene `*`. È un controllo
voluto: un'API aperta esegue OpenFOAM per chiunque raggiunga la porta.

## 3. Avvio

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```

`/api/health` risponde con `redis`, `worker`, `queue`, `disk` e `auth_required`:
`disk` contiene `free_mb`, `total_mb`, `used_percent`, `writable` e
`low_space`; `status` diventa `degraded` se il volume `DATA_ROOT` non è
scrivibile. Usa questi campi nel monitoraggio (il compose ha già un healthcheck
sul container API e un `celery inspect ping` sul worker). Il worker gira con
`-B` (beat integrato) per la pulizia TTL periodica. La porta 8000 deve restare
chiusa su Internet: l'accesso passa dal proxy.

## 4. Reverse proxy con TLS

Esempio Caddy (`/etc/caddy/Caddyfile`). Caddy ottiene il certificato da solo:

```caddyfile
cfd.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Esempio nginx:

```nginx
server {
    listen 443 ssl;
    server_name cfd.example.com;

    ssl_certificate     /etc/letsencrypt/live/cfd.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/cfd.example.com/privkey.pem;

    client_max_body_size 2G;   # uguale o maggiore di MAX_UPLOAD_MB

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # WebSocket degli eventi live
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```

**Rate limit dietro proxy.** Di default l'API ignora `X-Forwarded-For`: senza
questa precauzione chiunque potrebbe forgiare l'header e aggirare il limite dei
tentativi di login. Imposta `TRUSTED_PROXIES` con l'indirizzo del proxy (quello
visto dal container `api`: con la rete Docker predefinita di solito un IP
`172.18.0.x`, controllabile con `docker network inspect`). Solo le richieste
che arrivano da un proxy fidato usano l'header per l'IP reale del client.

Se aggiungi autenticazione al proxy, disattivala per `/api/health`, che è il
controllo di salute del container.

**CSRF.** Il browser invia automaticamente `Origin` corretto e il cookie
`ofweb_csrf`; il frontend rimanda il valore nell'header `X-CSRF-Token`. Se servi
la UI su un dominio diverso da quello dell'API, aggiungi quel dominio a
`CORS_ORIGINS`: le richieste cross-origin vengono accettate solo se l'origine è
in elenco. Gli script con `X-API-Key` non hanno bisogno del token CSRF.

## 5. Backup e ripristino

I dati persistenti stanno in due volumi: `cases` (`/data`: casi e
`users.json`) e `redis_data` (sessioni, lock, code e indici). Redis è stato
temporaneo e si ricostruisce, ma un dump rende il ripristino più pulito;
`users.json` e i casi sono l'unica fonte che non si ricrea.

### Backup

```bash
bash scripts/backup.sh
```

Lo script crea `backups/openfoam-backup-<data>.tar.gz` dentro il container
dell'API con `/data/cases`, `/data/users.json` e una copia consistente di
`/data/webui.db` (se esistono), poi lo copia in `./backups/`. In alternativa, a stack fermo:

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD":/backup \
  alpine tar czf /backup/cases-$(date +%F).tgz -C /data .
```

Conserva il file `.env` separatamente (e in un posto sicuro): senza
`API_KEY`, `REDIS_PASSWORD` e credenziali il backup non è riutilizzabile.
Per un dump Redis: `docker compose exec redis redis-cli -a "$REDIS_PASSWORD" BGSAVE`
e copia di `/data/dump.rdb` dal volume `redis_data`.

### Ripristino

1. Ferma lo stack: `docker compose down`.
2. Sostituisci il contenuto del volume `cases` con il backup, come root (i
   container girano come root, vedi i limiti noti):

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD:/backup" alpine \
  sh -c 'rm -rf /data/* && tar xzf /backup/openfoam-backup-AAAA-MM-GG.tar.gz -C /data'
```

3. Se usi un dump Redis, ripristinalo nel volume `redis_data` (`dump.rdb` in
   `/data`), oppure lascia Redis vuoto: indici e sessioni si ricostruiscono e
   tutti gli utenti dovranno rifare il login. Il `webui.db.bak` del backup va
   rinominato in `/data/webui.db`; se manca, l'API lo ricrea all'avvio
   importando i `case.json`.
4. Riavvia: `docker compose up -d`. Verifica `/api/health` e accedi con un
   account amministratore.
5. Se hai ripristinato `users.json` su una versione che ha cambiato lo schema,
   controlla il log dell'API: un file corrotto viene rinominato in
   `users.json.corrupt` e l'API non parte finché non viene ripristinato un
   file valido (comportamento fail-closed voluto).

## 6. Rotazione delle credenziali e revoca delle sessioni

### Ruotare `API_KEY`

La chiave API ha gli stessi permessi di un amministratore: trattala come una
password di root.

1. Genera la nuova chiave: `openssl rand -hex 32`.
2. Sostituisci `API_KEY` in `.env` (in locale e sui secret della CI).
3. Riavvia l'API: `docker compose up -d api`. Il worker non usa `API_KEY`.
4. Aggiorna gli script; la vecchia chiave smette di funzionare subito. Non è
   necessario revocare le sessioni browser.

### Ruotare `REDIS_PASSWORD`

Cambia il valore in `.env` e ricrea i container: `docker compose up -d --force-recreate`.
`REDIS_URL` viene derivato in compose, quindi API e worker restano allineati.
Le sessioni in Redis decadono con TTL o alla prima riconnessione.

### Revocare le sessioni

| Situazione | Cosa fare |
|---|---|
| Utente singolo, password o ruolo cambiati, account disattivato | `PATCH /api/users/{username}` o Impostazioni → Utenti. `auth_version` viene incrementato e tutte le sessioni di quell'utente diventano invalide alla richiesta successiva (`401`, `code=auth.session_revoked`). |
| Utente eliminato | `DELETE /api/users/{username}`: accesso negato immediatamente. |
| Logout | `POST /api/auth/logout` cancella la sessione corrente in Redis e i cookie. |
| Tutti gli utenti | Cancella le chiavi di sessione in Redis (`redis-cli -a "$REDIS_PASSWORD" --scan --pattern 'session:*' | xargs -r redis-cli -a "$REDIS_PASSWORD" DEL`) oppure riavvia Redis con un volume pulito: tutti devono rifare il login. |

`AUTH_PASSWORD` nel `.env` è l'account di bootstrap: cambiarlo richiede il
riavvio dell'API e non tocca gli utenti salvati in `users.json`.

## 7. Quote, cache e pulizia

- **Upload**: `MAX_UPLOAD_MB` limita il singolo file (**413**),
  `MAX_CASE_STORAGE_MB` e `MAX_TOTAL_STORAGE_MB` limitano lo spazio occupato
  (**507** `storage.quota_exceeded`). Le quote sono controllate durante lo
  streaming, quindi un file rifiutato non lascia residui sul disco.
- **Cache risultati**: `RESULTS_CACHE_MAX_ENTRIES` e `RESULTS_CACHE_BUDGET_MB`
  limitano la memoria dell'API (compose imposta `mem_limit: 8g`). Il worker ha
  `mem_limit: 16g` e `cpus: 8`.
- **Pulizia TTL**: `CASE_TTL_DAYS` (default 30) e
  `CASE_CLEANUP_INTERVAL_SECONDS` (default 3600; 0 = disattivata) rimuovono i
  casi non aggiornati nel beat del worker (`celery -B`, task
  `tasks.cleanup_old_cases`), saltando quelli con un job attivo. Un
  amministratore può accodarla subito con `POST /api/cases/cleanup?ttl_days=30`
  o usare `scripts/cleanup.sh` (promemoria interattivo via `find`).
- **Volume e disco**: `/api/health` scrive un file di prova in `DATA_ROOT`
  (`disk.writable`) e segnala `disk.low_space` sotto `MIN_FREE_MB`.
- **Log**: `LOG_FORMAT=json` per raccogliere i log come JSON con `request_id`.
- **CI e2e**: il job `e2e` usa un servizio Redis reale e verifica anche login,
  sessione e WebSocket con `scripts/check_auth_ws.py`.
- **Cronologia run**: lo stato terminale è in `case.json`; il result backend
  Celery scade dopo 7 giorni (`RESULT_EXPIRES_SECONDS`) e lo storico resta
  comunque leggibile.

## 8. Aggiornamento

Le immagini `api` e `worker` installano le dipendenze da `requirements.lock`
(pin diretti allineati tra backend e worker, in particolare `numpy` e
`trimesh`) per una build riproducibile.

```bash
git pull
docker compose build
docker compose up -d
```

I volumi restano. Controlla `GET /api/health`: la versione deve cambiare. Se
una release rimuove file Python, ricostruisci le immagini senza cache
(`docker compose build --no-cache api worker`) per evitare moduli vecchi.

## 9. Controlli di sicurezza e limiti noti

- Non pubblicare la porta 8000; tieni worker e Redis sulla rete privata di
  compose.
- `WEBUI_CONTROL_ENABLED=true` monta `/var/run/docker.sock` nell'API: chi ottiene accesso amministrativo all'API (o alla chiave `API_KEY`) può in pratica controllare Docker sull'host. Metti `false` se non usi i pulsanti di controllo servizi o se il socket non è necessario; in alternativa limita i permessi del socket a un proxy Docker dedicato.
- `SESSION_COOKIE_SECURE=true` solo con HTTPS, altrimenti il browser non invia
  il cookie.
- `ENABLE_TERMINAL=false` salvo necessità: i comandi sono whitelisted ma
  girano nel container del worker.
- I container API e worker girano come root. Il volume condiviso richiede un
  utente coerente: se cambi utente, fallo su entrambi e migra i permessi del
  volume.
- Il container GPU è sperimentale: base Ubuntu 22.04 con CUDA 13.5, senza
  cfMesh e non allineato all'immagine worker principale.
- L'immagine worker verifica `cartesianMesh -help` in fase di build e il job CI
  `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su una STL demo dentro
  l'immagine finale (cfMesh è nel pacchetto OpenFOAM ESI v2406).
- Il backup non include `.env`: conservalo a parte, cifrato.

## 10. Diagnostica rapida

| Controllo | Comando / campo | Esito atteso |
|---|---|---|
| Stato stack | `docker compose ps` e `curl -fsS http://127.0.0.1:8000/api/health` | Container `healthy`; `status: ok` (o `degraded` se il disco non è scrivibile), `redis: true`, `worker: true`, `disk.writable: true`, `disk.low_space: false`. |
| Coda e worker | `docker compose logs --tail=200 worker api redis` | Nessun errore di import; task `cleanup_old_cases` registrato nel beat. |
| Permessi volume | `docker compose exec api touch /data/.probe && docker compose exec api rm /data/.probe` | Nessun errore; se fallisce `/api/health` segnala `status: degraded`. |
| Login e cookie | `curl -i -X POST http://127.0.0.1:8000/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"..."}'` | `Set-Cookie: ofweb_session=...; HttpOnly; SameSite=Lax` e `ofweb_csrf`; con `SESSION_COOKIE_SECURE=true` serve HTTPS. |
| Errori strutturati | corpo JSON delle risposte 4xx/5xx | `{detail, message, code, params}`; usa `code` per diagnostica e automazioni. |
| Log JSON | `LOG_FORMAT=json` | Una riga JSON per evento con `request_id`; `X-Request-ID` rimandato nell'header della risposta. |
| Pulizia e DB | `POST /api/cases/cleanup?ttl_days=30` (admin), `ls -l /data/webui.db` | Task di pulizia accodato; casi vecchi rimossi dal worker (quelli con job attivo saltati); `webui.db` presente se `DATABASE_ENABLED=true`. |

Per il controllo completo via HTTP usa `python3 scripts/real_machine_check.py
--stl examples/cubo.stl --mesh cfMesh --cleanup` (14 controlli, report in
`reports/`); richiede stack avviato e credenziali in `.env`.
