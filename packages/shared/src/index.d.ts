export type PlayerId = 'p1' | 'p2'
export type GameType = 'tic-tac-toe' | 'connect-four' | 'rock-paper-scissors' | 'wordle-duel'
export type WordColor = 'absent' | 'present' | 'correct'
export type GameEnvelope = {
  protocol: 'strangerly.game.v1'
  gameId: string
  game: GameType
  sender: PlayerId
  event: string
  seq: number
  sentAt: number
  payload: Record<string, unknown>
}
export declare const GAME_TYPES: readonly GameType[]
export declare const WORD_BANK: readonly string[]
export declare const GameEngine: {
  protocol: 'strangerly.game.v1'
  makeMessage(input: Omit<GameEnvelope, 'protocol' | 'sentAt'>): GameEnvelope
  isMessage(value: unknown): value is GameEnvelope
}
export declare function otherPlayer(player: PlayerId): PlayerId
export declare function createTicState(first?: PlayerId): { board: Array<PlayerId | null>; turn: PlayerId; starter: PlayerId; winner: PlayerId | 'draw' | null }
export declare function playTicMove(state: ReturnType<typeof createTicState>, cell: number, player: PlayerId): ReturnType<typeof createTicState>
export declare function ticWinner(board: Array<PlayerId | null>): PlayerId | 'draw' | null
export declare function createConnectState(first?: PlayerId): { board: Array<Array<PlayerId | null>>; turn: PlayerId; winner: PlayerId | 'draw' | null; lastMove: { row: number; col: number } | null }
export declare function playConnectMove(state: ReturnType<typeof createConnectState>, col: number, player: PlayerId): ReturnType<typeof createConnectState>
export declare function connectWinner(board: Array<Array<PlayerId | null>>): PlayerId | 'draw' | null
export declare function scoreWord(answer: string, guess: string): WordColor[]
export declare function isValidWord(word: string): boolean
export declare function rpsResult(a: 'rock' | 'paper' | 'scissors', b: 'rock' | 'paper' | 'scissors'): 'p1' | 'p2' | 'draw'
