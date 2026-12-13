# Stranger se Vc and Chat web app

React and Vite client for chat setup, calls, moderation, games, friends, and the second-screen Space. Use the monorepo root [`README.md`](../../README.md) for local setup and Vercel deployment details.

The Vercel-facing environment names are `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_WS_URL`. Vite is configured to expose these two public values to the browser. Never put `METERED_API_KEY`, database credentials, or other server secrets in this app.
