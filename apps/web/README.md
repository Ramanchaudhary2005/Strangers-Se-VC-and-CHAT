# Stranger se Vc and Chat web

Responsive landing page and WebRTC chat interface built with React and Vite. The API, Socket.IO signaling, and matchmaking service live in `apps/server`.

The `/chat` room includes a side-by-side game drawer with Tic-Tac-Toe, Connect Four, commit/reveal Rock-Paper-Scissors, and a committed-answer Wordle duel. Game messages use `packages/shared` and the call data channel; text-only mode uses the authenticated Socket.IO room relay.

The optional AI check runs `@vladmandic/human` in a Web Worker against three local webcam frames. Frames stay in the browser; only the `male`, `female`, or `unknown` estimate is included in matchmaking. The worker downloads Human model files from its configured public model host.

Stranger se Vc and Chat Space pairs a second screen at `/space` using a short-lived code created during an active call. Call mirroring and screen sharing use WebRTC peer connections; screen-share media is sent from the Space device to the other participant over a separate peer connection.

## Run locally

Run Redis, install both packages, then from this directory use:

```sh
npm install
npm --prefix ../server install
npm run dev
```

Vite serves the UI at `http://localhost:5173` and proxies API/Socket.IO traffic to `apps/server` on port `3001`.

For production, set `VITE_API_URL` to the API origin (for example, `https://api.yourdomain.in`) in Vercel. The browser uses that origin for HTTP requests and Socket.IO. The server must set `FRONTEND_URL` to the exact deployed web origin.

## Optional server configuration

- `REDIS_URL` sets the Redis connection used for presence and matchmaking (defaults to local Redis).
- `DEVICE_TOKEN_SECRET` sets the HMAC key for anonymous device tokens. Set a unique secret in production.
- Set `VITE_GRIEVANCE_OFFICER_NAME`, `VITE_GRIEVANCE_OFFICER_EMAIL`, and `VITE_GRIEVANCE_OFFICER_ADDRESS` to publish the India grievance contact. The legal pages are available at `/legal/terms`, `/legal/privacy`, `/legal/safety`, and `/legal/grievance`.
- `TURN_SECRET` and `TURN_URLS` configure time-limited Coturn credentials. Set both for production WebRTC calls.
- `FRONTEND_URL` is the server's exact allowed HTTP and Socket.IO browser origin (defaults to `http://localhost:5173` in development).
- `PORT` changes the API/Socket.IO port (defaults to `3001`).

Build the client with `npm run build`; build and start the API separately from `apps/server`.
