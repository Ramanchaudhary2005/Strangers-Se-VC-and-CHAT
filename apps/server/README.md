# Stranger se Vc and Chat API

Express and Socket.IO service for anonymous identity, matchmaking, moderation, Friends, and Strangerly Space. PostgreSQL access uses Prisma Client with the Neon adapter. Redis handles queues, presence, and short-lived session state.

Run this service from the monorepo root using the instructions in [`../../README.md`](../../README.md). Copy `.env.example` to `.env` for local development. `npm run start:prod` applies Prisma migrations before listening on `0.0.0.0` at `PORT` (default `4000`).

Metered TURN credentials are fetched server-side from the configured Metered domain and cached for five minutes. If Metered is unconfigured or unavailable, the server shares the public Google STUN server. The Metered API key must only be configured on the server.
