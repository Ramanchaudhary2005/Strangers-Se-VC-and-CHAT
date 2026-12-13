import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { createConnectState, createTicState, GameEngine, isValidWord, otherPlayer, playConnectMove, playTicMove, rpsResult, scoreWord, WORD_BANK, type GameEnvelope, type GameType, type PlayerId, type WordColor } from '@strangerly/shared'

type Invite = { gameId: string; game: GameType; sender: PlayerId }
export type TttData = ReturnType<typeof createTicState>
export type ConnectData = ReturnType<typeof createConnectState>
export type RpsData = { round: number; scores: Record<PlayerId, number>; commits: Partial<Record<PlayerId, string>>; reveals: Partial<Record<PlayerId, 'rock' | 'paper' | 'scissors'>>; lastResult: PlayerId | 'draw' | null; winner: PlayerId | 'draw' | null; error: string }
export type WordRow = { letters: string; colors: WordColor[] }
export type WordProgress = { colors: WordColor[][]; attempts: number; solved: boolean; done: boolean }
export type WordleData = { host: PlayerId; commitment: string; rows: WordRow[]; opponent: WordProgress; done: boolean; solved: boolean; winner: PlayerId | 'draw' | null; verified: boolean | null; answer?: string; pending: boolean; error: string }
export type GameSession = { gameId: string; game: GameType; host: PlayerId; phase: 'waiting' | 'playing' | 'finished'; data: TttData | ConnectData | RpsData | WordleData }

const blankProgress = (): WordProgress => ({ colors: [], attempts: 0, solved: false, done: false })
const initialRps = (): RpsData => ({ round: 1, scores: { p1: 0, p2: 0 }, commits: {}, reveals: {}, lastResult: null, winner: null, error: '' })
const allowedGames: GameType[] = ['tic-tac-toe', 'connect-four', 'rock-paper-scissors', 'wordle-duel']

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('')
}
const wordCommitText = (gameId: string, word: string, nonce: string) => `strangerly-wordle-v1:${gameId}:${word}:${nonce}`
const rpsCommitText = (gameId: string, round: number, player: PlayerId, choice: string, nonce: string) => `strangerly-rps-v1:${gameId}:${round}:${player}:${choice}:${nonce}`

export function useMiniGames({ matchId, role, sendGameEvent, subscribeGameMessages }: {
  matchId: string | null
  role: PlayerId
  sendGameEvent: (message: GameEnvelope) => void
  subscribeGameMessages: (listener: (message: GameEnvelope) => void) => () => void
}) {
  const [session, setSession] = useState<GameSession | null>(null)
  const sessionRef = useRef<GameSession | null>(null)
  const [incomingInvite, setIncomingInvite] = useState<Invite | null>(null)
  const [outgoingInvite, setOutgoingInvite] = useState<Invite | null>(null)
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const seqs = useRef(new Map<string, number>())
  const receivedSeqs = useRef(new Map<string, number>())
  const wordSecrets = useRef(new Map<string, { word: string; nonce: string }>() )
  const rpsSecrets = useRef(new Map<string, { choice: 'rock' | 'paper' | 'scissors'; nonce: string }>() )
  const sentRpsReveals = useRef(new Set<string>())
  const pendingWordGuess = useRef('')
  const currentMatch = useRef(matchId)
  const messageChain = useRef(Promise.resolve())

  const setCurrent = useCallback((update: (current: GameSession | null) => GameSession | null) => {
    const next = update(sessionRef.current)
    sessionRef.current = next
    setSession(next)
  }, [])

  const send = useCallback((gameId: string, game: GameType, event: string, payload: Record<string, unknown> = {}) => {
    const seq = (seqs.current.get(gameId) ?? 0) + 1
    seqs.current.set(gameId, seq)
    sendGameEvent(GameEngine.makeMessage({ gameId, game, sender: role, event, seq, payload }))
  }, [role, sendGameEvent])

  const startSession = useCallback(async (invite: Invite) => {
    if (invite.game === 'wordle-duel') {
      const words = WORD_BANK.filter((word) => word.length === 5)
      const random = crypto.getRandomValues(new Uint32Array(1))[0] % words.length
      const word = words[random]
      const nonce = crypto.randomUUID()
      const commitment = await sha256(wordCommitText(invite.gameId, word, nonce))
      wordSecrets.current.set(invite.gameId, { word, nonce })
      const data: WordleData = { host: role, commitment, rows: [], opponent: blankProgress(), done: false, solved: false, winner: null, verified: null, pending: false, error: '' }
      const next: GameSession = { gameId: invite.gameId, game: invite.game, host: role, phase: 'playing', data }
      setCurrent(() => next)
      setOutgoingInvite(null)
      send(invite.gameId, invite.game, 'started', { commitment })
      setOpen(true)
      return
    }
    const data = invite.game === 'tic-tac-toe' ? createTicState(role) : invite.game === 'connect-four' ? createConnectState(role) : initialRps()
    const next: GameSession = { gameId: invite.gameId, game: invite.game, host: role, phase: 'playing', data }
    setCurrent(() => next)
    setOutgoingInvite(null)
    send(invite.gameId, invite.game, 'started', { state: data })
    setOpen(true)
  }, [role, send, setCurrent])

  const onMessage = useCallback(async (message: GameEnvelope) => {
    if (!GameEngine.isMessage(message) || message.sender === role) return
    const seqKey = `${message.gameId}:${message.sender}`
    const lastSeq = receivedSeqs.current.get(seqKey) ?? 0
    if (message.seq <= lastSeq) return
    receivedSeqs.current.set(seqKey, message.seq)
    const payload = message.payload
    if (message.event === 'invite') {
      if (!allowedGames.includes(message.game)) return
      if (sessionRef.current?.phase === 'playing') {
        send(message.gameId, message.game, 'invite-response', { accepted: false, reason: 'busy' })
        return
      }
      setIncomingInvite({ gameId: message.gameId, game: message.game, sender: message.sender })
      return
    }
    if (message.event === 'invite-response') {
      const pending = outgoingInvite
      if (!pending || pending.gameId !== message.gameId || pending.game !== message.game) return
      if (payload.accepted === true) await startSession(pending)
      else { setOutgoingInvite(null); setNotice(payload.reason === 'busy' ? 'They’re already playing a game.' : 'Maybe another time.'); window.setTimeout(() => setNotice(''), 3000) }
      return
    }
    if (message.event === 'started') {
      if (message.game === 'wordle-duel' && typeof payload.commitment === 'string') {
        const data: WordleData = { host: message.sender, commitment: payload.commitment, rows: [], opponent: blankProgress(), done: false, solved: false, winner: null, verified: null, pending: false, error: '' }
        setCurrent(() => ({ gameId: message.gameId, game: message.game, host: message.sender, phase: 'playing', data }))
        setOpen(true)
      } else if (payload.state && typeof payload.state === 'object' && allowedGames.includes(message.game)) {
        setCurrent(() => ({ gameId: message.gameId, game: message.game, host: message.sender, phase: 'playing', data: payload.state as GameSession['data'] }))
        setOpen(true)
      }
      setIncomingInvite(null); setOutgoingInvite(null)
      return
    }
    const current = sessionRef.current
    if (!current || current.gameId !== message.gameId || current.game !== message.game) return
    if (message.event === 'game-end') { setCurrent((game) => game?.gameId === message.gameId ? { ...game, phase: 'finished' } : game); return }

    if (message.game === 'tic-tac-toe') {
      if (message.event === 'tic-move' && Number.isInteger(payload.cell)) {
        setCurrent((game) => {
          if (!game || game.gameId !== message.gameId || game.game !== 'tic-tac-toe') return game
          const state = playTicMove(game.data as ReturnType<typeof createTicState>, payload.cell as number, message.sender)
          return state === game.data ? game : { ...game, data: state, phase: state.winner ? 'finished' : 'playing' }
        })
      }
      if (message.event === 'tic-rematch') {
        setCurrent((game) => {
          if (!game || game.gameId !== message.gameId || game.game !== 'tic-tac-toe' || !(game.data as TttData).winner) return game
          const first = payload.first === 'p1' || payload.first === 'p2' ? payload.first : otherPlayer((game.data as TttData).starter)
          return { ...game, data: createTicState(first), phase: 'playing' }
        })
      }
    }
    if (message.game === 'connect-four' && message.event === 'connect-drop' && Number.isInteger(payload.column)) {
      setCurrent((game) => {
        if (!game || game.gameId !== message.gameId || game.game !== 'connect-four') return game
        const state = playConnectMove(game.data as ReturnType<typeof createConnectState>, payload.column as number, message.sender)
        return state === game.data ? game : { ...game, data: state, phase: state.winner ? 'finished' : 'playing' }
      })
    }
    if (message.game === 'rock-paper-scissors') await handleRpsMessage(message, payload, sessionRef, setCurrent)
    if (message.game === 'wordle-duel') await handleWordleMessage(message, payload, role, sessionRef, wordSecrets, pendingWordGuess, send, setCurrent)
  }, [role, outgoingInvite, send, startSession, setCurrent])

  useEffect(() => subscribeGameMessages((message) => {
    messageChain.current = messageChain.current.then(() => onMessage(message)).catch(() => undefined)
  }), [subscribeGameMessages, onMessage])
  useEffect(() => {
    if (currentMatch.current === matchId) return
    currentMatch.current = matchId
    sessionRef.current = null
    setSession(null); setIncomingInvite(null); setOutgoingInvite(null); setOpen(false); setNotice('')
    wordSecrets.current.clear(); rpsSecrets.current.clear(); sentRpsReveals.current.clear(); pendingWordGuess.current = ''
    seqs.current.clear(); receivedSeqs.current.clear()
  }, [matchId])

  useEffect(() => {
    if (!session || session.game !== 'rock-paper-scissors' || session.phase !== 'playing') return
    const data = session.data as RpsData
    if (!data.commits.p1 || !data.commits.p2 || data.reveals[role]) return
    const secret = rpsSecrets.current.get(`${session.gameId}:${data.round}`)
    if (!secret) return
    const key = `${session.gameId}:${data.round}`
    if (sentRpsReveals.current.has(key)) return
    sentRpsReveals.current.add(key)
    send(session.gameId, session.game, 'rps-reveal', { round: data.round, choice: secret.choice, nonce: secret.nonce })
    setCurrent((game) => game?.gameId === session.gameId && game.game === 'rock-paper-scissors' ? resolveRpsReveal(game, role, secret.choice) : game)
  }, [session, role, send, setCurrent])

  function inviteGame(game: GameType) {
    if (session?.phase === 'playing') return
    const gameId = crypto.randomUUID()
    const invite = { gameId, game, sender: role as PlayerId }
    setOutgoingInvite(invite); setIncomingInvite(null); setNotice('')
    send(gameId, game, 'invite')
  }

  function answerInvite(accept: boolean) {
    const invite = incomingInvite
    if (!invite) return
    send(invite.gameId, invite.game, 'invite-response', { accepted: accept })
    setIncomingInvite(null)
    if (accept) {
      setOutgoingInvite({ ...invite, sender: role })
      setCurrent(() => ({ gameId: invite.gameId, game: invite.game, host: invite.sender, phase: 'waiting', data: initialData(invite.game) }))
      setOpen(true)
    }
  }

  function playTic(cell: number) {
    const current = sessionRef.current
    if (!current || current.game !== 'tic-tac-toe') return
    const next = playTicMove(current.data as TttData, cell, role)
    if (next === current.data) return
    setCurrent((game) => game?.gameId === current.gameId ? { ...game, data: next, phase: next.winner ? 'finished' : 'playing' } : game)
    send(current.gameId, current.game, 'tic-move', { cell })
  }

  function rematchTic() {
    const current = sessionRef.current
    if (!current || current.game !== 'tic-tac-toe' || !(current.data as TttData).winner) return
    const first = otherPlayer((current.data as TttData).starter)
    setCurrent((game) => game?.gameId === current.gameId ? { ...game, data: createTicState(first), phase: 'playing' } : game)
    send(current.gameId, current.game, 'tic-rematch', { first })
  }

  function dropConnect(column: number) {
    const current = sessionRef.current
    if (!current || current.game !== 'connect-four') return
    const next = playConnectMove(current.data as ConnectData, column, role)
    if (next === current.data) return
    setCurrent((game) => game?.gameId === current.gameId ? { ...game, data: next, phase: next.winner ? 'finished' : 'playing' } : game)
    send(current.gameId, current.game, 'connect-drop', { column })
  }

  async function chooseRps(choice: 'rock' | 'paper' | 'scissors') {
    const current = sessionRef.current
    if (!current || current.game !== 'rock-paper-scissors') return
    const data = current.data as RpsData
    if (data.winner || data.commits[role]) return
    const nonce = crypto.randomUUID()
    const commitment = await sha256(rpsCommitText(current.gameId, data.round, role, choice, nonce))
    rpsSecrets.current.set(`${current.gameId}:${data.round}`, { choice, nonce })
    setCurrent((game) => game?.gameId === current.gameId && game.game === 'rock-paper-scissors' ? { ...game, data: { ...(game.data as RpsData), commits: { ...(game.data as RpsData).commits, [role]: commitment } } } : game)
    send(current.gameId, current.game, 'rps-commit', { round: data.round, commitment })
  }

  function nextRpsRound() {
    const current = sessionRef.current
    if (!current || current.game !== 'rock-paper-scissors') return
    const data = current.data as RpsData
    if (!data.lastResult || data.winner) return
    setCurrent((game) => game?.gameId === current.gameId && game.game === 'rock-paper-scissors' ? { ...game, data: { ...initialRps(), round: data.round + 1, scores: data.scores } } : game)
    send(current.gameId, current.game, 'rps-next', { round: data.round })
  }

  function guessWord(guess: string) {
    const current = sessionRef.current
    if (!current || current.game !== 'wordle-duel') return { ok: false, error: 'The game is not ready.' }
    const data = current.data as WordleData
    if (data.done || data.rows.length >= 6 || data.pending) return { ok: false, error: 'This board is finished.' }
    const word = guess.toLowerCase()
    if (!isValidWord(word)) return { ok: false, error: 'Try a word from the game dictionary.' }
    if (data.host === role) {
      const secret = wordSecrets.current.get(current.gameId)
      if (!secret) return { ok: false, error: 'The word is not ready yet.' }
      const colors = scoreWord(secret.word, word)
      const rows = [...data.rows, { letters: word, colors }]
      const solved = word === secret.word
      const done = solved || rows.length >= 6
      const nextData = { ...data, rows, solved, done, winner: null }
      setCurrent((game) => game?.gameId === current.gameId ? { ...game, data: nextData, phase: done && (solved || data.opponent.done) ? 'finished' : 'playing' } : game)
      send(current.gameId, current.game, 'word-progress', { player: role, colors: rows.map((row) => row.colors), attempts: rows.length, solved, done })
      if (solved || (done && data.opponent.done)) revealWord(current, nextData, role, wordSecrets, send, setCurrent)
    } else {
      pendingWordGuess.current = word
      setCurrent((game) => game?.gameId === current.gameId && game.game === 'wordle-duel' ? { ...game, data: { ...(game.data as WordleData), pending: true, error: '' } } : game)
      send(current.gameId, current.game, 'word-guess', { guess: word, attempt: data.rows.length + 1 })
    }
    return { ok: true, error: '' }
  }

  function closeGame() { setOpen(false) }
  function endGame() {
    const current = sessionRef.current
    if (current) {
      send(current.gameId, current.game, 'game-end')
      setCurrent((game) => game?.gameId === current.gameId ? null : game)
    }
    setOpen(false)
  }
  function clearNotice() { setNotice('') }

  return { session, incomingInvite, outgoingInvite, open, notice, inviteGame, answerInvite, playTic, rematchTic, dropConnect, chooseRps, nextRpsRound, guessWord, setOpen, closeGame, endGame, clearNotice, role }
}

function initialData(game: GameType): GameSession['data'] {
  if (game === 'tic-tac-toe') return createTicState()
  if (game === 'connect-four') return createConnectState()
  if (game === 'rock-paper-scissors') return initialRps()
  return { host: 'p1', commitment: '', rows: [], opponent: blankProgress(), done: false, solved: false, winner: null, verified: null, pending: false, error: '' }
}

async function handleRpsMessage(message: GameEnvelope, payload: Record<string, unknown>, sessionRef: MutableRefObject<GameSession | null>, setCurrent: (update: (current: GameSession | null) => GameSession | null) => void) {
  const current = sessionRef.current
  if (!current || current.gameId !== message.gameId || current.game !== 'rock-paper-scissors') return
  const data = current.data as RpsData
  if (message.event === 'rps-commit' && payload.round === data.round && typeof payload.commitment === 'string' && !data.commits[message.sender]) {
    setCurrent((game) => game?.gameId === message.gameId && game.game === 'rock-paper-scissors' ? { ...game, data: { ...(game.data as RpsData), commits: { ...(game.data as RpsData).commits, [message.sender]: payload.commitment as string } } } : game)
    return
  }
  if (message.event === 'rps-reveal' && payload.round === data.round && ['rock', 'paper', 'scissors'].includes(String(payload.choice)) && typeof payload.nonce === 'string') {
    const commitment = data.commits[message.sender]
    const expected = await sha256(rpsCommitText(message.gameId, data.round, message.sender, String(payload.choice), payload.nonce))
    if (!commitment || commitment !== expected) {
      setCurrent((game) => game?.gameId === message.gameId && game.game === 'rock-paper-scissors' ? { ...game, data: { ...(game.data as RpsData), error: 'Choice reveal did not match its commitment.' } } : game)
      return
    }
    setCurrent((game) => game?.gameId === message.gameId ? resolveRpsReveal(game, message.sender, payload.choice as 'rock' | 'paper' | 'scissors') : game)
    return
  }
  if (message.event === 'rps-next' && payload.round === data.round && data.lastResult && !data.winner) {
    setCurrent((game) => game?.gameId === message.gameId && game.game === 'rock-paper-scissors' ? { ...game, data: { ...initialRps(), round: data.round + 1, scores: data.scores } } : game)
  }
}

function resolveRpsReveal(game: GameSession, player: PlayerId, choice: 'rock' | 'paper' | 'scissors'): GameSession {
  if (game.game !== 'rock-paper-scissors') return game
  const data = game.data as RpsData
  const reveals = { ...data.reveals, [player]: choice }
  if (!reveals.p1 || !reveals.p2 || data.lastResult) return { ...game, data: { ...data, reveals } }
  const result = rpsResult(reveals.p1, reveals.p2)
  const scores = { ...data.scores }
  if (result !== 'draw') scores[result]++
  const winner = scores.p1 >= 2 ? 'p1' : scores.p2 >= 2 ? 'p2' : data.round >= 3 ? (scores.p1 === scores.p2 ? 'draw' : scores.p1 > scores.p2 ? 'p1' : 'p2') : null
  return { ...game, phase: winner ? 'finished' : 'playing', data: { ...data, reveals, scores, lastResult: result, winner, error: '' } }
}

async function handleWordleMessage(message: GameEnvelope, payload: Record<string, unknown>, role: PlayerId, sessionRef: MutableRefObject<GameSession | null>, secrets: MutableRefObject<Map<string, { word: string; nonce: string }>>, pending: MutableRefObject<string>, send: (gameId: string, game: GameType, event: string, payload?: Record<string, unknown>) => void, setCurrent: (update: (current: GameSession | null) => GameSession | null) => void) {
  const current = sessionRef.current
  if (!current || current.gameId !== message.gameId || current.game !== 'wordle-duel') return
  if (current.phase === 'finished' && message.event !== 'word-reveal') return
  const data = current.data as WordleData
  if (message.event === 'word-guess' && data.host === role && message.sender !== role && typeof payload.guess === 'string') {
    const guess = payload.guess.toLowerCase()
    const secret = secrets.current.get(current.gameId)
    if (!secret || data.solved || (data.done && data.opponent.done) || !isValidWord(guess) || Number(payload.attempt) !== data.opponent.attempts + 1 || data.opponent.done) return
    const colors = scoreWord(secret.word, guess)
    const solved = guess === secret.word
    const attempts = data.opponent.attempts + 1
    const opponent = { colors: [...data.opponent.colors, colors], attempts, solved, done: solved || attempts >= 6 }
    const nextData = { ...data, opponent }
    setCurrent((game) => game?.gameId === current.gameId ? { ...game, data: nextData, phase: solved || (data.done && opponent.done) ? 'finished' : 'playing' } : game)
    send(current.gameId, current.game, 'word-feedback', { attempt: attempts, colors, solved, done: opponent.done })
    if (solved || (data.done && opponent.done)) revealWord(current, nextData, role, secrets, send, setCurrent)
    return
  }
  if (message.event === 'word-feedback' && data.host !== role && typeof payload.attempt === 'number' && Array.isArray(payload.colors)) {
    const letters = pending.current
    if (!letters || payload.attempt !== data.rows.length + 1) return
    const colors = payload.colors.filter((color): color is WordColor => color === 'correct' || color === 'present' || color === 'absent')
    if (colors.length !== 5) return
    pending.current = ''
    const solved = payload.solved === true
    const done = payload.done === true
    const rows = [...data.rows, { letters, colors }]
    setCurrent((game) => game?.gameId === current.gameId && game.game === 'wordle-duel' ? { ...game, data: { ...(game.data as WordleData), rows, solved, done, pending: false, error: '' }, phase: solved ? 'finished' : 'playing' } : game)
    return
  }
  if (message.event === 'word-progress' && payload.player === message.sender && Array.isArray(payload.colors)) {
    const colors = (payload.colors as unknown[]).map((row) => Array.isArray(row) ? row.filter((color): color is WordColor => color === 'correct' || color === 'present' || color === 'absent') : []).filter((row) => row.length === 5).slice(0, 6)
    if (message.sender === role) return
    const opponent = { colors, attempts: Math.min(6, Number(payload.attempts) || colors.length), solved: payload.solved === true, done: payload.done === true }
    setCurrent((game) => game?.gameId === current.gameId && game.game === 'wordle-duel' ? { ...game, data: { ...(game.data as WordleData), opponent } } : game)
    return
  }
  if (message.event === 'word-reveal' && data.host !== role && typeof payload.word === 'string' && typeof payload.nonce === 'string') {
    const word = payload.word.toLowerCase()
    const verified = isValidWord(word) && await sha256(wordCommitText(current.gameId, word, payload.nonce)) === data.commitment && data.rows.every((row) => JSON.stringify(row.colors) === JSON.stringify(scoreWord(word, row.letters)))
    const opponentSolved = data.opponent.solved
    const winner: PlayerId | 'draw' = data.solved && opponentSolved ? (data.rows.length === data.opponent.attempts ? 'draw' : data.rows.length < data.opponent.attempts ? role : otherPlayer(role)) : data.solved ? role : opponentSolved ? otherPlayer(role) : 'draw'
    setCurrent((game) => game?.gameId === current.gameId && game.game === 'wordle-duel' ? { ...game, phase: 'finished', data: { ...(game.data as WordleData), winner, done: true, verified, answer: word, error: verified ? '' : 'This word did not match the committed game.' } } : game)
  }
}

function revealWord(game: GameSession, data: WordleData, role: PlayerId, secrets: React.MutableRefObject<Map<string, { word: string; nonce: string }>>, send: (gameId: string, game: GameType, event: string, payload?: Record<string, unknown>) => void, setCurrent: (update: (current: GameSession | null) => GameSession | null) => void) {
  const secret = secrets.current.get(game.gameId)
  if (!secret || data.winner) return
  const opponentSolved = data.opponent.solved
  const winner: PlayerId | 'draw' = data.solved && opponentSolved ? (data.rows.length === data.opponent.attempts ? 'draw' : data.rows.length < data.opponent.attempts ? role : otherPlayer(role)) : data.solved ? role : opponentSolved ? otherPlayer(role) : 'draw'
  setCurrent((current) => current?.gameId === game.gameId && current.game === 'wordle-duel' ? { ...current, phase: 'finished', data: { ...(current.data as WordleData), winner, done: true, verified: true, answer: secret.word } } : current)
  send(game.gameId, game.game, 'word-reveal', { word: secret.word, nonce: secret.nonce })
}
