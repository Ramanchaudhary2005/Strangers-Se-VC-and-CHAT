# Stranger se Vc and Chat

Accountless video, voice, and text matching with on-device age and gender estimation, moderation and blocking, mutual Friends, and second-screen Space calls.

## Stack

- Web client: React + Vite, deployed to Vercel from `apps/web`.
- API and Socket.IO: Express, deployed to Render from `apps/server`.
- Database: Neon PostgreSQL, schema and migrations managed by Prisma.
- Queue, presence, and temporary state: Upstash Redis over TLS (`rediss://`).
- WebRTC relay: Metered Open Relay credentials fetched by the server and cached for five minutes. Google STUN is used if Metered is not configured or unavailable. Outgoing video is capped at 750 kbps.

## Local development

Requirements: Node.js 20 or newer, npm, and Docker Compose.

1. Install the web and server dependencies:

   ```sh
   npm --prefix apps/server ci
   npm --prefix apps/web ci
   ```

2. Start local PostgreSQL and Redis:

   ```sh
   docker compose up -d postgres redis
   ```

3. Copy `apps/server/.env.example` to `apps/server/.env` and `apps/web/.env.example` to `apps/web/.env.local`. The defaults match the local Compose services. The examples are ignored by Git as local env files; the `.env.example` templates remain tracked.

4. Create the database tables and start both apps:

   ```sh
   npm --prefix apps/server run db:migrate
   npm --prefix apps/web run dev
   ```

The web app runs at `http://localhost:5173`; the API and Socket.IO run at `http://localhost:4000`. Vite proxies local API and Socket.IO traffic to the server.

## Deploy the web app to Vercel

Import this repository with the repository root as the Vercel project root. The checked-in `vercel.json` installs and builds `apps/web` and publishes its Vite output. Add these Production environment variables:

- `NEXT_PUBLIC_API_URL`: the Render service URL, such as `https://stranger-se-vc-chat.onrender.com`.
- `NEXT_PUBLIC_WS_URL`: the same Render service URL; Socket.IO negotiates WebSocket transport automatically.

The Vite config explicitly exposes the `NEXT_PUBLIC_` prefix for these requested variable names. Vercel preview URLs are supported by the server only when `ALLOW_VERCEL_PREVIEWS=true`.

## Deploy the server to Render

Create a Node web service from this repository with the repository root as its Root Directory. This keeps `packages/shared` available to the server's local package dependency.

- Build command: `npm --prefix apps/server ci && npm --prefix apps/server run build`
- Start command: `npm --prefix apps/server run start:prod`
- Health check path: `/api/health`

Set the service environment variables from `apps/server/.env.example`. Use the Neon pooled connection string for `DATABASE_URL`, an Upstash TLS URL beginning with `rediss://` for `REDIS_URL`, and a long random `JWT_SECRET`. Set `PORT` to Render's assigned port value or leave it unset; the server defaults to port `4000` and binds to `0.0.0.0`.

Set `FRONTEND_URL` to the exact production Vercel origin, such as `https://stranger-se-vc-chat.vercel.app`. Set `ALLOW_VERCEL_PREVIEWS=true` only if preview deployments need API access; this allows HTTPS origins under `*.vercel.app` in addition to `FRONTEND_URL`.

Set `METERED_DOMAIN` to the Metered app domain (for example, `your-app.metered.live`) and `METERED_API_KEY` to the credential API key. Keep the API key only on Render; the backend fetches Metered credentials and shares the short-lived ICE-server list with the clients.

Render and Vercel use different domains, so browser identity is sent as a signed bearer token for REST and as `auth.token` for Socket.IO. An `HttpOnly; SameSite=None; Secure` cookie is retained as a fallback in production.

## Database migrations

Prisma migrations are stored in `apps/server/prisma/migrations`. `npm run start:prod` runs `prisma migrate deploy` before starting the API. Use a Neon connection string with migration permissions. The checked-in initial migration creates the moderation, device-ban, and friendship tables.

## Checks

Run the full workspace typecheck and production build from the repository root:

```sh
npm run typecheck
npm run build
```

Shared game protocol and matching helpers live in `packages/shared`.
