# Production deployment

This guide covers a Linux server with Docker and a TLS reverse proxy.
For local use see the [manual](README.md).

## 1. Requirements

- Docker Engine 24+ with the Compose plugin.
- A DNS name that points to the server.
- At least 4 CPUs, 16 GB of RAM and 50 GB of disk. OpenFOAM jobs use CPU and
  disk heavily.

## 2. Configuration

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
```

Edit `.env`:

| Variable | Production value |
|---|---|
| `APP_ENV` | `production` |
| `API_KEY` | `openssl rand -hex 32` |
| `REDIS_PASSWORD` | long alphanumeric string |
| `CORS_ORIGINS` | the public origin only, e.g. `https://cfd.example.com` |
| `DATA_ROOT` | `/data` (volume) |
| `ENABLE_TERMINAL` | `false` |

With `APP_ENV=production` the API **does not start** if `API_KEY` is empty or
if `CORS_ORIGINS` contains `*`. This check is intentional: an open API runs
OpenFOAM for anyone who reaches the port.

## 3. Start

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```

Port 8000 must stay closed on the Internet. Access goes through the proxy.

## 4. TLS reverse proxy

Caddy example (`/etc/caddy/Caddyfile`). Caddy gets the certificate itself:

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

    client_max_body_size 2G;   # same as or larger than MAX_UPLOAD_MB

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        # live event WebSocket
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```

If you add authentication at the proxy, exclude `/api/health`: it is the
container health check.

## 5. Backup

Data lives in the `cases` volume (cases and results) and `redis_data` (queue
and locks). Redis is not critical: it holds temporary state only.

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD":/backup \
  alpine tar czf /backup/cases-$(date +%F).tgz -C /data .
```

Keep `.env` separately: without `API_KEY` and `REDIS_PASSWORD` the backup is
not reusable.

## 6. Update

```bash
git pull
docker compose build
docker compose up -d
```

The volumes stay. Check `GET /api/health`: the version must change.

## 7. Known limits

- The API and worker containers run as root. The shared volume needs a
  consistent user: a non-root API alone cannot write cases created by the
  worker. If you change the user, change it on both sides and migrate the
  volume permissions.
- The API keeps one results mesh in memory. Very large cases need enough RAM
  and `mem_limit` (the compose file uses 8 GB for the API).
- `API_KEY` is no longer embedded in the JavaScript bundle: it is for scripts
  and CI. The browser uses session-cookie login; local accounts (admin/user
  roles, case sharing) are managed in Settings. With `API_KEY` set the UI still
  needs an account or `AUTH_PASSWORD`. For Internet-facing cases keep a TLS
  reverse proxy in front.
