# Stranger se Vc and Chat server

Express, Socket.IO, Redis-backed presence and matchmaking, PostgreSQL-backed moderation and friendships, room signaling, and anonymous signed identities.

## Run locally

Start Redis and PostgreSQL, configure `DATABASE_URL`, then install dependencies and run:

```sh
npm install
npm run dev
```


## Configuration

- `REDIS_URL` Redis connection (defaults to local Redis).
- `DATABASE_URL` PostgreSQL connection string (defaults to `postgres://postgres:postgres@127.0.0.1:5432/strangerly`).
- `DEVICE_TOKEN_SECRET` HMAC key for anonymous device tokens. Required in production.
- `TURN_SECRET` Coturn shared secret. Required in production.
- `TURN_URLS` comma-separated TURN URLs included in short-lived match credentials.
- `FRONTEND_URL` exact allowed browser origin for both HTTP CORS and Socket.IO. Production requires it; local development defaults to `http://localhost:5173`.
- `PORT` listening port, defaults to `3001`.


Run `npm run typecheck` and `npm run build` from the monorepo root. Production startup runs `prisma migrate deploy` before the server. See `deploy/README.md` for the Mumbai VPS and Vercel setup.
