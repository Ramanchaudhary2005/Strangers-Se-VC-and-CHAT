# Production deployment

This setup keeps the React/Vite frontend on Vercel and runs the Express + Socket.IO API, PostgreSQL, Redis, Coturn, and Caddy on a Linux VPS in Mumbai.

## Vercel

Import the repository with the repository root as the Vercel Root Directory. The root `vercel.json` installs the web package, builds it, publishes `apps/web/dist`, and routes the SPA paths through `index.html`.

Set these Vercel Production environment variables:

- `VITE_API_URL=https://api.yourdomain.in`
- `VITE_GRIEVANCE_OFFICER_NAME`, `VITE_GRIEVANCE_OFFICER_EMAIL`, and `VITE_GRIEVANCE_OFFICER_ADDRESS`

Set the same deployed frontend origin as `FRONTEND_URL` on the VPS. HTTP and Socket.IO CORS use this single exact origin. If using Vercel preview deployments, configure the corresponding server origin deliberately; preview origins are not implicitly allowed.

## VPS

Provision a Linux host in Mumbai with Docker Compose, a static public IPv4, and DNS records for `api.yourdomain.in` and `turn.yourdomain.in` pointing to the host. Issue a publicly trusted certificate for the TURN hostname and place its files at `/etc/letsencrypt/live/turn.yourdomain.in/fullchain.pem` and `privkey.pem`. Caddy obtains and renews HTTPS certificates for the API hostname.


Edit `deploy/Caddyfile` and `deploy/turnserver.conf` to use your real domain. The Compose command injects `TURN_SECRET`, `TURN_DOMAIN`, and `TURN_EXTERNAL_IP` into Coturn at startup. Keep the `static-auth-secret` line in the config aligned as well when using the config file outside Compose.

Start the stack from the repository root:

```sh
docker compose --env-file .env.production -f deploy/docker-compose.prod.yml up -d --build
```

The server runs Prisma migrations before accepting traffic. The included initial migration is for a fresh database. If adopting an existing database whose tables were previously created by the server's startup DDL, compare its schema to `apps/server/prisma/schema.prisma` and baseline it with `prisma migrate resolve --applied 20261213000000_initial` before deployment; do not run the create-table migration over those existing tables. PostgreSQL and Redis are private to the Compose network and persist data in named volumes. Back up PostgreSQL and Redis volumes before upgrades or host maintenance.

Allow inbound TCP `80` and `443` for Caddy, UDP `443` if using HTTP/3, UDP and TCP `3478` for TURN, TCP `5349` for TURNS, and UDP `49152-65535` for relayed media. Coturn uses host networking on Linux, so `TURN_EXTERNAL_IP` must be the VPS public IPv4. Do not expose PostgreSQL or Redis ports publicly.

