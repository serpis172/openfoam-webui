# Production deployment

> 🇮🇹 [Versione italiana](../it/DEPLOY.md) · [Manual](README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Security](../../SECURITY.md) · [Changelog](../../CHANGELOG.md)

Guide for a Linux server with Docker and a TLS reverse proxy. For local use see
the [manual](README.md).

```mermaid
flowchart TB
  U[User<br/>browser] -- HTTPS --> P[TLS reverse proxy<br/>Caddy · nginx · Traefik]
  P -- HTTP :8000 --> A[api<br/>FastAPI + static frontend]
  subgraph compose[Private Docker network]
    A -- REST / WebSocket --> R[(redis<br/>redis:7-alpine)]
    R -- Celery task --> W[worker<br/>-B · --concurrency=2]
    W -- Pub/Sub events --> R
    A <-- /data --> V[(cases volume<br/>cases · users.json · webui.db)]
    W <-- /data --> V
    A -. Docker socket (WEBUI_CONTROL_ENABLED) .-> D[Docker Engine]
  end
```

## Table of contents

1. [Requirements](#1-requirements)
2. [Configuration](#2-configuration)
3. [Start](#3-start)
4. [TLS reverse proxy](#4-tls-reverse-proxy)
5. [Backup and restore](#5-backup-and-restore)
6. [Credential rotation and session revocation](#6-credential-rotation-and-session-revocation)
7. [Quotas, cache and cleanup](#7-quotas-cache-and-cleanup)
8. [Update](#8-update)
9. [Security checklist and known limits](#9-security-checklist-and-known-limits)
10. [Quick diagnostics](#10-quick-diagnostics)

## 1. Requirements

- Docker Engine 24+ with the Compose plugin.
- A DNS name pointing to the server.
- At least 4 CPUs, 16 GB RAM and 50 GB disk: OpenFOAM jobs are CPU- and
  disk-intensive.
- A TLS reverse proxy (Caddy, nginx, Traefik).

## 2. Configuration

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
```

Important `.env` variables:

| Variable | Production value | Why |
|---|---|---|
| `APP_ENV` | `production` | Enables startup checks, disables `/docs` and `/openapi.json`, adds HSTS. |
| `API_KEY` | `openssl rand -hex 32` | Key for scripts and CI. Required in production. Never embedded in the JS bundle. |
| `REDIS_PASSWORD` | long alphanumeric string | Compose derives `REDIS_URL`; must not need URL encoding. |
| `AUTH_PASSWORD` (or `AUTH_PASSWORD_HASH`) | strong admin password | Bootstrap admin account; create further users in Settings → Users. |
| `CORS_ORIGINS` | the single public origin, e.g. `https://cfd.example.com` | `*` is rejected in production. Empty = no CORS (the UI is served from the same origin). |
| `SESSION_COOKIE_SECURE` | `true` | Session cookie only over HTTPS. With `false` the API logs a startup warning. |
| `TRUSTED_PROXIES` | reverse proxy IP or CIDR, e.g. `172.18.0.2` | Only from these addresses does the API read `X-Forwarded-For` for the real client IP in login rate limiting. |
| `CSRF_ENABLED` | `true` | `Origin`/`Sec-Fetch-Site` check and double-submit token on mutating requests. |
| `DATA_ROOT` | `/data` (volume) | Cases, `users.json`, reports and `webui.db` (SQLite). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / empty (`DATA_ROOT/webui.db`) | SQLite index of cases/runs; `false` falls back to `case.json` only. |
| `LOG_FORMAT` | `text` | `json` emits one JSON line per log with `request_id` (for log collectors). |
| `MIN_FREE_MB` | `1024` | Below this free space `/api/health` reports `disk.low_space`. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | e.g. `4096` / `0` (unlimited) or a disk-based value | Storage quotas; beyond them uploads answer **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | API LRU cache for VTK meshes: bounds result memory. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Automatic cleanup of old cases in the worker beat and interval between runs (0 = disabled; the API queues the task for manual cleanup). |
| `ENABLE_TERMINAL` | `false` | Whitelisted terminal, off unless needed. No UI uses it. |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Geometry extensions allowed for upload and repair. |
| `WEBUI_CONTROL_ENABLED` | `true` | Mounts the Docker socket in the API for the **Restart WebUI** / **Stop WebUI** buttons in Settings (admins only). `false` disables the control: use `./scripts/webui.sh`. The Docker socket is root-equivalent on the host. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Single-file limit (**413**) and maximum number of cases. |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` / `DEFAULT_PROCESSORS` | `86400` / `10` / `4` | Job timeout, maximum job starts per case per minute (**429**) and default MPI processors. |

`CASE_ROOT` (default `/data/cases`) is used by the worker only and is derived in `docker-compose.yml` from `DATA_ROOT`: it is not an API setting.

With `APP_ENV=production` the API **refuses to start** if `API_KEY` is empty, no
user credential exists, or `CORS_ORIGINS` contains `*`. This is deliberate: an
open API runs OpenFOAM for anyone who can reach the port.

## 3. Start

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```

`/api/health` returns `redis`, `worker`, `queue`, `disk` and `auth_required`:
`disk` contains `free_mb`, `total_mb`, `used_percent`, `writable` and
`low_space`; `status` becomes `degraded` when the `DATA_ROOT` volume is not
writable. Use these fields for monitoring (compose already has an API health
check and a `celery inspect ping` on the worker). The worker runs with `-B`
(embedded beat) for periodic TTL cleanup. Port 8000 must stay closed to the
Internet: access goes through the proxy.

## 4. TLS reverse proxy

Caddy example (`/etc/caddy/Caddyfile`); Caddy gets the certificate by itself:

```caddyfile
cfd.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

nginx example:

```nginx
server {
    listen 443 ssl;
    server_name cfd.example.com;

    ssl_certificate     /etc/letsencrypt/live/cfd.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/cfd.example.com/privkey.pem;

    client_max_body_size 2G;   # equal to or greater than MAX_UPLOAD_MB

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # WebSocket for live events
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```

**Rate limiting behind a proxy.** By default the API ignores
`X-Forwarded-For`: without this protection anyone could forge the header and
bypass the login attempt limit. Set `TRUSTED_PROXIES` to the proxy address as
seen by the `api` container (usually a `172.18.0.x` address on the default
Docker network; check with `docker network inspect`). Only requests coming from
a trusted proxy use the header for the real client IP.

If you add proxy authentication, disable it for `/api/health`, the container
health check.

**CSRF.** The browser automatically sends the right `Origin` and the
`ofweb_csrf` cookie; the frontend echoes it in the `X-CSRF-Token` header. If the
UI is served from a different domain than the API, add that domain to
`CORS_ORIGINS`: cross-origin requests are accepted only from listed origins.
Scripts using `X-API-Key` do not need the CSRF token.

## 5. Backup and restore

Persistent data lives in two volumes: `cases` (`/data`: cases and
`users.json`) and `redis_data` (sessions, locks, queues and indexes). Redis is
ephemeral and rebuilds itself, but a dump makes the restore cleaner;
`users.json` and the cases are the only data that cannot be recreated.

### Backup

```bash
bash scripts/backup.sh
```

The script creates `backups/openfoam-backup-<date>.tar.gz` inside the API
container with `/data/cases`, `/data/users.json` and a consistent copy of
`/data/webui.db` (if present), then copies it to `./backups/`. Alternatively, with the stack stopped:

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD":/backup \
  alpine tar czf /backup/cases-$(date +%F).tgz -C /data .
```

Keep `.env` separately and safely: without `API_KEY`, `REDIS_PASSWORD` and the
user credentials the backup cannot be reused. For a Redis dump:
`docker compose exec redis redis-cli -a "$REDIS_PASSWORD" BGSAVE`, then copy
`/data/dump.rdb` from the `redis_data` volume.

### Restore

1. Stop the stack: `docker compose down`.
2. Replace the `cases` volume content with the backup, as root (containers run
   as root, see known limits):

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD:/backup" alpine \
  sh -c 'rm -rf /data/* && tar xzf /backup/openfoam-backup-YYYY-MM-DD.tar.gz -C /data'
```

3. If you have a Redis dump, restore it into the `redis_data` volume
   (`dump.rdb` under `/data`); otherwise leave Redis empty: indexes and sessions
   are rebuilt and every user must log in again. Rename the backup's
   `webui.db.bak` to `/data/webui.db`; if it is missing, the API recreates it
   at startup by importing the `case.json` files.
4. Start again: `docker compose up -d`. Check `/api/health` and log in with an
   admin account.
5. If you restored `users.json` onto a release that changed its schema, check
   the API log: a corrupt file is renamed to `users.json.corrupt` and the API
   refuses to start until a valid file is restored (fail-closed by design).

## 6. Credential rotation and session revocation

### Rotating `API_KEY`

The API key has admin-level rights: treat it like a root password.

1. Generate the new key: `openssl rand -hex 32`.
2. Replace `API_KEY` in `.env` (locally and in CI secrets).
3. Restart the API: `docker compose up -d api`. The worker does not use
   `API_KEY`.
4. Update your scripts; the old key stops working immediately. Browser sessions
   do not need to be revoked.

### Rotating `REDIS_PASSWORD`

Change the value in `.env` and recreate the containers:
`docker compose up -d --force-recreate`. `REDIS_URL` is derived by compose, so
API and worker stay aligned. Redis sessions expire by TTL or at the next
reconnection.

### Revoking sessions

| Situation | What to do |
|---|---|
| Single user, password or role changed, account disabled | `PATCH /api/users/{username}` or Settings → Users. `auth_version` increases and every session of that user becomes invalid on the next request (`401`, `code=auth.session_revoked`). |
| User deleted | `DELETE /api/users/{username}`: access denied immediately. |
| Logout | `POST /api/auth/logout` deletes the current Redis session and cookies. |
| Everyone | Delete the session keys in Redis (`redis-cli -a "$REDIS_PASSWORD" --scan --pattern 'session:*' | xargs -r redis-cli -a "$REDIS_PASSWORD" DEL`) or restart Redis with a clean volume: everyone must log in again. |

`AUTH_PASSWORD` in `.env` is the bootstrap account: changing it requires an API
restart and does not touch users stored in `users.json`.

## 7. Quotas, cache and cleanup

- **Uploads**: `MAX_UPLOAD_MB` limits a single file (**413**),
  `MAX_CASE_STORAGE_MB` and `MAX_TOTAL_STORAGE_MB` limit used space (**507**
  `storage.quota_exceeded`). Quotas are checked while streaming, so a rejected
  file leaves no residue on disk.
- **Results cache**: `RESULTS_CACHE_MAX_ENTRIES` and `RESULTS_CACHE_BUDGET_MB`
  bound API memory (compose sets `mem_limit: 8g`). The worker has
  `mem_limit: 16g` and `cpus: 8`.
- **TTL cleanup**: `CASE_TTL_DAYS` (default 30) and
  `CASE_CLEANUP_INTERVAL_SECONDS` (default 3600; 0 = disabled) remove untouched
  cases in the worker beat (`celery -B`, task `tasks.cleanup_old_cases`) and
  skip busy ones. An admin can queue it immediately with
  `POST /api/cases/cleanup?ttl_days=30` or use `scripts/cleanup.sh` (interactive
  `find` reminder).
- **Volume and disk**: `/api/health` writes a test file in `DATA_ROOT`
  (`disk.writable`) and reports `disk.low_space` below `MIN_FREE_MB`.
- **Logs**: `LOG_FORMAT=json` to collect logs as JSON with `request_id`.
- **e2e CI**: the `e2e` job uses a real Redis service and also checks login,
  session and WebSocket with `scripts/check_auth_ws.py`.
- **Run history**: the terminal state lives in `case.json`; the Celery result
  backend expires after 7 days (`RESULT_EXPIRES_SECONDS`) and the history stays
  readable anyway.

## 8. Update

The `api` and `worker` images install dependencies from `requirements.lock`
(direct pins aligned between backend and worker, notably `numpy` and
`trimesh`) for a reproducible build.

```bash
git pull
docker compose build
docker compose up -d
```

Volumes are preserved. Check `GET /api/health`: the version must change. If a
release removes Python files, rebuild without cache
(`docker compose build --no-cache api worker`) to avoid stale modules.

## 9. Security checklist and known limits

- Do not publish port 8000; keep worker and Redis on the private compose
  network.
- `WEBUI_CONTROL_ENABLED=true` mounts `/var/run/docker.sock` in the API: anyone with admin access to the API (or to `API_KEY`) can effectively control Docker on the host. Set `false` if you do not use the service-control buttons or do not need the socket; alternatively restrict socket permissions to a dedicated Docker proxy.
- `SESSION_COOKIE_SECURE=true` only with HTTPS, otherwise the browser refuses
  to send the cookie.
- Keep `ENABLE_TERMINAL=false` unless needed: commands are whitelisted but run
  inside the worker container.
- API and worker containers run as root. The shared volume needs a consistent
  user: if you change the user, change it on both and migrate volume
  permissions.
- The GPU container is experimental: Ubuntu 22.04 with CUDA 13.5, no cfMesh and
  not aligned with the main worker image.
- The worker image checks `cartesianMesh -help` at build time, and the
  `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL
  inside the final image (cfMesh is in the OpenFOAM ESI v2406 package).
- Backups do not include `.env`: keep it separately, encrypted.

## 10. Quick diagnostics

| Check | Command / field | Expected result |
|---|---|---|
| Stack status | `docker compose ps` and `curl -fsS http://127.0.0.1:8000/api/health` | Containers `healthy`; `status: ok` (or `degraded` if the volume is not writable), `redis: true`, `worker: true`, `disk.writable: true`, `disk.low_space: false`. |
| Queue and worker | `docker compose logs --tail=200 worker api redis` | No import errors; `cleanup_old_cases` task registered in the beat. |
| Volume permissions | `docker compose exec api touch /data/.probe && docker compose exec api rm /data/.probe` | No error; if it fails `/api/health` reports `status: degraded`. |
| Login and cookie | `curl -i -X POST http://127.0.0.1:8000/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"..."}'` | `Set-Cookie: ofweb_session=...; HttpOnly; SameSite=Lax` and `ofweb_csrf`; with `SESSION_COOKIE_SECURE=true` HTTPS is required. |
| Structured errors | JSON body of 4xx/5xx responses | `{detail, message, code, params}`; use `code` for diagnostics and automation. |
| JSON logs | `LOG_FORMAT=json` | One JSON line per event with `request_id`; `X-Request-ID` echoed in the response header. |
| Cleanup and DB | `POST /api/cases/cleanup?ttl_days=30` (admin), `ls -l /data/webui.db` | Cleanup task queued; old cases removed by the worker (those with an active job skipped); `webui.db` present when `DATABASE_ENABLED=true`. |

For the full HTTP check run `python3 scripts/real_machine_check.py --stl
examples/cubo.stl --mesh cfMesh --cleanup` (14 checks, report in `reports/`);
it requires a running stack and credentials in `.env`.
