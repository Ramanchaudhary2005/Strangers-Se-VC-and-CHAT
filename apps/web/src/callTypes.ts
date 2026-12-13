export type TurnCredentials = { urls: string[]; username: string; credential: string; expiresAt: number }
export type MatchPayload = {
  roomId: string
  partnerMeta: { sharedInterests: string[]; approximateDistance: string | null; isInitiator: boolean }
  turnCredentials: TurnCredentials
}
export type ChatMessage = { id: string; kind: 'text' | 'game'; from: 'me' | 'them'; text: string; at: number }
