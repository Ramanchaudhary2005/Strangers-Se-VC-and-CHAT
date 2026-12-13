# `@strangerly/shared`

Shared game protocol and deterministic rules used by `apps/web` and `apps/server`.

`GameEngine` creates and validates versioned game envelopes (`strangerly.game.v1`). Messages include a game id, game type, sender role, event name, sequence number, and payload. WebRTC calls use the `chat-and-games` RTCDataChannel; text-only mode uses the authenticated Socket.IO room relay.

The package also exports Tic-Tac-Toe and Connect Four reducers, Wordle scoring and dictionary validation, and Rock-Paper-Scissors result calculation.
