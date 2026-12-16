# Deploy in produzione

Questa guida copre un server Linux con Docker e un reverse proxy con TLS.
Per l'uso locale vedi il [manuale](README.md).

## 1. Requisiti

- Docker Engine 24+ con il plugin Compose.
- Un nome DNS che punta al server.
- Almeno 4 CPU, 16 GB di RAM e 50 GB di disco. I job OpenFOAM usano CPU e
  disco in modo intenso.

## 2. Configurazione

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
```

Modifica `.env`:

| Variabile | Valore in produzione |
|---|---|
| `APP_ENV` | `production` |
| `API_KEY` | `openssl rand -hex 32` |
| `REDIS_PASSWORD` | stringa alfanumerica lunga |
| `CORS_ORIGINS` | la sola origine pubblica, es. `https://cfd.example.com` |
| `DATA_ROOT` | `/data` (volume) |
| `ENABLE_TERMINAL` | `false` |

Con `APP_ENV=production` l'API **non parte** se `API_KEY` è vuota o se
`CORS_ORIGINS` contiene `*`. È un controllo voluto: un'API aperta esegue
OpenFOAM per chiunque raggiunga la porta.

## 3. Avvio

```bash
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:8000/api/health
```

La porta 8000 deve restare chiusa su Internet. L'accesso passa dal proxy.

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
        # WebSocket degli eventi live
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```

Se aggiungi autenticazione al proxy, disattivala per `/api/health`, che è il
controllo di salute del container.

## 5. Backup

I dati stanno nel volume `cases` (casi e risultati) e `redis_data` (code e
lock). Redis non è critico: contiene solo stato temporaneo.

```bash
docker run --rm -v openfoam-webui_cases:/data -v "$PWD":/backup \
  alpine tar czf /backup/cases-$(date +%F).tgz -C /data .
```

Conserva il file `.env` separatamente: senza `API_KEY` e `REDIS_PASSWORD` il
backup non è riutilizzabile.

## 6. Aggiornamento

```bash
git pull
docker compose build
docker compose up -d
```

I volumi restano. Controlla `GET /api/health`: la versione deve cambiare.

## 7. Limiti noti

- I container API e worker girano come root. Il volume condiviso richiede un
  utente coerente: un utente non root solo sull'API non può scrivere i casi
  creati dal worker. Se cambi utente, cambialo su entrambi e migra i
  permessi del volume.
- L'API tiene in memoria una sola mesh di risultati. Con casi molto grandi
  servono RAM e `mem_limit` adeguati (il compose usa 8 GB per l'API).
- `API_KEY` non finisce più nel bundle JavaScript: è per script e CI. Il
  browser usa il login con cookie di sessione; gli account locali (ruoli
  admin/user, condivisione dei casi) si gestiscono da Impostazioni. Con
  `API_KEY` impostata serve comunque un account o `AUTH_PASSWORD` per la UI.
  Per casi esposti a Internet metti comunque davanti un reverse proxy con TLS.
