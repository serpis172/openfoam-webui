# Security policy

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

This is a **single-user** tool that runs real CFD jobs on your machine:

* `API_KEY` is a padlock on the port, not per-user authentication. The key is
  embedded in the JavaScript bundle when the frontend is built, so anyone who
  can load the page can read it. For multi-user or Internet-facing deployments
  put a reverse proxy with real authentication in front and do not publish
  port 8000.
* `AUTH_PASSWORD` (or `AUTH_PASSWORD_HASH`) enables the login page: scrypt hash,
  session in Redis (in-memory fallback), HttpOnly cookie, login rate limit. It is
  still **one account**, with no user list, roles or per-user cases. Set
  `SESSION_COOKIE_SECURE=true` only behind HTTPS.
* Without `API_KEY` and without a password every `/api` route is open to anyone
  who can reach the host. The API logs a warning at startup; it is meant for
  local development.
* Jobs execute OpenFOAM in the worker container. File names, solver names,
  boundary-condition names, dictionary values and terminal commands are all
  validated or whitelisted on both sides (API and worker), because a value
  that reaches `argv` or a generated dictionary is code execution.
* File access is confined to the case directory: every path goes through
  `safe_join` (no `..`, no symlink escaping) and the static file handler
  checks `is_relative_to`. Uploads are size-limited (`MAX_UPLOAD_MB`).
* `ENABLE_TERMINAL` is off by default. When enabled, only a fixed whitelist of
  commands runs, with fixed arguments.

## Hardening checklist for a deployment

1. Set `API_KEY` (e.g. `openssl rand -hex 32`) and `REDIS_PASSWORD`
   (alphanumeric) in `.env` before the first start.
2. Set `CORS_ORIGINS` to the exact origin you serve from, never `*`.
3. Keep the worker and Redis on a private network; expose only the API port
   (and only through your reverse proxy).
4. Keep `ENABLE_TERMINAL=false` unless you need the whitelisted console.
5. Update regularly: Dependabot opens weekly PRs, and a scheduled CI job runs
   `pip-audit` and `npm audit`.
