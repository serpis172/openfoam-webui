# Security policy

## Contents

- [Reporting a vulnerability](#reporting-a-vulnerability)
- [Supported versions](#supported-versions)
- [Threat model, in short](#threat-model-in-short)
- [Hardening checklist for a deployment](#hardening-checklist-for-a-deployment)
- [Documentation](#documentation)

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
("Report a vulnerability" on the Security tab) or write to the maintainer
listed on the GitHub profile.

Include the affected endpoint or file, the version (the value in
`backend/app/version.py` or `GET /api/health`), and the smallest reproduction
you have. You will get an acknowledgement within a few days; fixes are
released on `main` and listed in `CHANGELOG.md`.

## Supported versions

Only the latest `main` is supported. This project ships as a container stack,
not as a library.

## Threat model, in short

This tool runs real CFD jobs on your machine:

* **Accounts and roles.** Local accounts live in `DATA_ROOT/users.json`
  (scrypt hashes) with roles `admin` and `user`. Admins see and manage all cases
  and users; standard users see their own cases and those shared with them.
  `AUTH_USERNAME`/`AUTH_PASSWORD` remain as a bootstrap admin. A corrupt
  `users.json` is renamed to `.corrupt` and the API refuses to open (fail-closed)
  instead of silently starting without users.
* **Sessions.** Login creates an HttpOnly, `SameSite=Lax` cookie backed by a
  Redis session (in-memory fallback when Redis is unavailable). Set
  `SESSION_COOKIE_SECURE=true` only behind HTTPS. Each user has an
  `auth_version`: changing password or role, or disabling the account, revokes
  every session of that user immediately. Logout deletes the session. Login is
  rate limited by **IP + username** with progressive backoff and `Retry-After`;
  behind a reverse proxy set `TRUSTED_PROXIES` so `X-Forwarded-For` is used only
  from trusted addresses. Without it, forged headers are ignored.
* **CSRF.** With `CSRF_ENABLED=true` (default), mutating requests must carry a
  matching `Origin`/`Sec-Fetch-Site` or the double-submit token
  (`ofweb_csrf` cookie and `X-CSRF-Token` header). Scripts using `X-API-Key` are
  exempt because they do not rely on ambient cookies.
* **`API_KEY`.** For scripts and CI only (`X-API-Key` header, WebSocket first
  message). It is **not** embedded in the browser bundle: the UI authenticates
  with the session cookie. With `API_KEY` set, a browser user still needs a
  local account or `AUTH_PASSWORD`. The key grants full admin access: treat it
  like a root password, keep it out of logs and rotate it if it leaks.
* **Open mode.** Without `API_KEY` and without any account every `/api` route
  is open to anyone who can reach the host. The API logs a warning at startup;
  this mode is for local development only.
* **Service control (Docker socket).** Administrators can restart or stop the
  Compose stack from Settings (`WEBUI_CONTROL_ENABLED=true`, default). The API
  then mounts `/var/run/docker.sock`, which is root-equivalent on the host:
  anyone with admin access to the API or with `API_KEY` can control Docker.
  Set `WEBUI_CONTROL_ENABLED=false` if you do not need the buttons, or restrict
  the socket to a dedicated Docker proxy.
* **Production hardening.** With `APP_ENV=production` the API refuses to start
  without `API_KEY`, a user credential and `CORS_ORIGINS` without `*`. It
  disables `/docs` and `/openapi.json`, adds HSTS, and sends security headers
  (nosniff, X-Frame-Options, Referrer-Policy, CSP) on every response. A startup
  warning is logged when `SESSION_COOKIE_SECURE` is off.
* **OpenFOAM safety.** Jobs execute OpenFOAM in the worker container. File
  names, solver names, boundary-condition names, dictionary values and terminal
  commands are validated or whitelisted on both sides (API and worker), because
  a value that reaches `argv` or a generated dictionary is code execution.
  Generated dictionaries are re-parsed with foamlib.
* **File access and quotas.** Every path goes through `safe_join` (no `..`, no
  symlink escaping) and the static handler checks `is_relative_to`. Uploads are
  size-limited (`MAX_UPLOAD_MB`) and quota-limited per case and total
  (`MAX_CASE_STORAGE_MB`, `MAX_TOTAL_STORAGE_MB`, HTTP 507), written atomically.
  `case.json` cannot be deleted through the file endpoint.
* **Terminal.** `ENABLE_TERMINAL` is off by default. When enabled, only a fixed
  whitelist of commands runs with fixed arguments, as a Celery job in the
  worker container.
* **Errors and logs.** API errors are `{detail, message, code, params}` with a
  stable `code`; unexpected exceptions answer 500 with a generic message, while
  the real stack trace is logged server-side only.

## Hardening checklist for a deployment

1. Set `API_KEY` (`openssl rand -hex 32`), `REDIS_PASSWORD` (alphanumeric) and
   an admin `AUTH_PASSWORD` (or `AUTH_PASSWORD_HASH`) in `.env` before the first
   start, then create additional users from Settings → Users. Set
   `APP_ENV=production`.
2. Set `CORS_ORIGINS` to the exact origin you serve from, never `*`.
3. Put a TLS reverse proxy in front, set `SESSION_COOKIE_SECURE=true`, do not
   publish port 8000, and set `TRUSTED_PROXIES` to the proxy IP/CIDR so login
   rate limiting sees the real client address.
4. Keep the worker and Redis on a private network; expose only the API through
   the proxy. Use `GET /api/health` (fields `redis`, `worker`, `queue`, `disk`
   with `writable` and `low_space`; `status: degraded` if `DATA_ROOT` is not
   writable) for monitoring. Logs can be emitted as JSON with `LOG_FORMAT=json`
   and a `request_id`; no headers or bodies with secrets are logged.
5. Keep `ENABLE_TERMINAL=false` unless you need the whitelisted console. Set
   `WEBUI_CONTROL_ENABLED=false` if you do not need Restart/Stop from Settings
   (it mounts the root-equivalent Docker socket in the API).
6. Back up `DATA_ROOT` (cases, `users.json`, SQLite `webui.db`) with `scripts/backup.sh` and
   keep `.env` separately, encrypted. See `docs/it/DEPLOY.md` / `docs/en/DEPLOY.md`
   for restore and credential rotation (`API_KEY`, `REDIS_PASSWORD`, session
   revocation).
7. Update regularly: Dependabot opens weekly PRs, and a scheduled CI job runs
   `pip-audit` and `npm audit`.

## Documentation

| Document | Content |
|---|---|
| [README.md](README.md) | Project overview, quick start, screenshot tour and documentation index. |
| [docs/it/README.md](docs/it/README.md) · [docs/en/README.md](docs/en/README.md) | Full user manual (IT/EN): features, configuration, workspace, results, limits. |
| [docs/it/TUTORIAL.md](docs/it/TUTORIAL.md) · [docs/en/TUTORIAL.md](docs/en/TUTORIAL.md) | Step-by-step external-flow tutorial with screenshots. |
| [docs/it/ARCHITECTURE.md](docs/it/ARCHITECTURE.md) · [docs/en/ARCHITECTURE.md](docs/en/ARCHITECTURE.md) | Components, data on disk, security model, API/worker pipelines, diagrams. |
| [docs/it/API.md](docs/it/API.md) · [docs/en/API.md](docs/en/API.md) | REST/WebSocket reference, error codes, authentication. |
| [docs/it/DEPLOY.md](docs/it/DEPLOY.md) · [docs/en/DEPLOY.md](docs/en/DEPLOY.md) | Production deployment, backup/restore, credential rotation, hardening. |
| [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md) | Release history and internal engineering log (Italian). |
