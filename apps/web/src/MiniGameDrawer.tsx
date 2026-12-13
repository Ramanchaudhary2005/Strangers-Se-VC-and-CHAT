import { FormEvent, useEffect, useState } from 'react'
import { ArrowLeft, ArrowUp, BadgeCheck, BookOpen, Check, CircleHelp, Gamepad2, Hand, RotateCcw, ShieldCheck, Sparkles, X, Zap } from 'lucide-react'
import type { GameType, PlayerId } from '@strangerly/shared'
import type { ConnectData, GameSession, RpsData, TttData, WordleData } from './useMiniGames'

const games: { id: GameType; title: string; description: string; Icon: typeof Gamepad2; time: string }[] = [
  { id: 'tic-tac-toe', title: 'Tic-Tac-Toe', description: 'A tiny classic, best played together.', Icon: Sparkles, time: '2 min' },
  { id: 'connect-four', title: 'Connect Four', description: 'Drop a disc. Make a line of four.', Icon: CircleHelp, time: '3 min' },
  { id: 'rock-paper-scissors', title: 'Rock Paper Scissors', description: 'Best of three. Choices stay hidden.', Icon: Hand, time: '1 min' },
  { id: 'wordle-duel', title: '5-Letter Wordle Duel', description: 'Race to solve the same secret word.', Icon: BookOpen, time: '4 min' },
]
const labels: Record<GameType, string> = Object.fromEntries(games.map(({ id, title }) => [id, title])) as Record<GameType, string>

type Props = {
  session: GameSession | null
  role: PlayerId
  outgoingInvite: { gameId: string; game: GameType } | null
  notice: string
  onInvite: (game: GameType) => void
  onClose: () => void
  onEnd: () => void
  onClearNotice: () => void
  onTicMove: (cell: number) => void
  onTicRematch: () => void
  onConnectDrop: (column: number) => void
  onRpsChoose: (choice: 'rock' | 'paper' | 'scissors') => void
  onRpsNext: () => void
  onWordGuess: (guess: string) => { ok: boolean; error: string }
}

export function GameInviteBanner({ invite, onAccept, onDecline }: { invite: { game: GameType } | null; onAccept: () => void; onDecline: () => void }) {
  if (!invite) return null
  return <div className="game-incoming-banner"><span className="incoming-game-icon"><Gamepad2 size={18} /></span><div className="incoming-game-copy"><b>Game invite</b><small>They’d like to play {labels[invite.game]} with you.</small></div><button className="invite-accept" onClick={onAccept}>Play <span>↗</span></button><button className="invite-decline" onClick={onDecline} aria-label="Decline game invite"><X size={15} /></button></div>
}

export default function MiniGameDrawer({ session, role, outgoingInvite, notice, onInvite, onClose, onEnd, onClearNotice, onTicMove, onTicRematch, onConnectDrop, onRpsChoose, onRpsNext, onWordGuess }: Props) {
  return <div className="minigame-drawer">
    <div className="minigame-head"><div className="minigame-title-icon"><Gamepad2 size={18} /></div><div><span className="chat-kicker">A LITTLE FRIENDLY PLAY</span><h2>{session ? labels[session.game] : 'Play a mini game'}</h2></div><button className="game-close" onClick={onClose} aria-label="Back to chat"><ArrowLeft size={17} /></button></div>
    {notice && <button className="game-notice" onClick={onClearNotice}>{notice}<X size={13} /></button>}
    {session?.phase === 'waiting' && <div className="game-waiting"><span className="game-wait-spinner" /><b>Getting your game ready…</b><small>One moment while your friend joins in.</small></div>}
    {!session && <div className="game-picker"><p>Pick something quick and fun. Your call stays right here.</p>{outgoingInvite && <div className="outgoing-game-invite"><span className="invite-dot" /> Invite sent for {labels[outgoingInvite.game]}<small>Waiting for them to accept…</small></div>}<div className="game-choice-list">{games.map(({ id, title, description, Icon, time }) => <button className="game-choice" key={id} onClick={() => onInvite(id)} disabled={Boolean(outgoingInvite)}><span className={`choice-game-icon ${id}`}><Icon size={17} /></span><span className="choice-game-copy"><b>{title}</b><small>{description}</small></span><span className="game-time">{time}<ArrowUp size={12} /></span></button>)}</div><div className="games-safety"><ShieldCheck size={14} /> Games use the same private call connection.</div></div>}
    {session?.game === 'tic-tac-toe' && <TicTacToe session={session} role={role} onMove={onTicMove} onRematch={onTicRematch} />}
    {session?.game === 'connect-four' && <ConnectFour session={session} role={role} onDrop={onConnectDrop} onEnd={onEnd} />}
    {session?.game === 'rock-paper-scissors' && <RockPaperScissors session={session} role={role} onChoose={onRpsChoose} onNext={onRpsNext} onEnd={onEnd} />}
    {session?.game === 'wordle-duel' && <WordleDuel session={session} role={role} onGuess={onWordGuess} onEnd={onEnd} />}
    {session && <div className="game-panel-foot"><span><Zap size={12} /> Live in your call</span>{session.phase === 'finished' && <button onClick={onEnd}>Finish game</button>}</div>}
  </div>
}

function TicTacToe({ session, role, onMove, onRematch }: { session: GameSession; role: PlayerId; onMove: (cell: number) => void; onRematch: () => void }) {
  const state = session.data as TttData
  const myMark = role === 'p1' ? 'X' : 'O'
  const winner = state.winner === 'draw' ? 'A lovely draw.' : state.winner ? `${state.winner === role ? 'You' : 'They'} got three in a row!` : session.phase === 'finished' ? 'Your friend ended the game.' : state.turn === role ? 'Your turn' : 'Their turn'
  return <div className="game-content ttt-content"><div className="game-statusline"><span>{winner}</span><span className="turn-mark"><i className={role === 'p1' ? 'p1' : 'p2'}>{myMark}</i> You</span></div><div className="tic-board">{state.board.map((cell, index) => <button className={`tic-cell ${cell ? cell.toLowerCase() : ''}`} key={index} onClick={() => onMove(index)} disabled={session.phase !== 'playing' || Boolean(state.winner) || state.turn !== role || Boolean(cell)} aria-label={`Cell ${index + 1}${cell ? `: ${cell}` : ''}`}>{cell}</button>)}</div><div className="game-resultline">{state.winner ? <><span className="game-result-copy">{state.winner === 'draw' ? 'Nobody loses. Rematch?' : state.winner === role ? 'Nice one! Play again?' : 'Your friend wins this round.'}</span><button className="small-game-action" onClick={onRematch}><RotateCcw size={13} /> Rematch</button></> : <span className="game-hint">{session.phase === 'finished' ? 'This game has ended.' : state.turn === role ? 'Pick a square to place your mark.' : 'Your friend is thinking…'}</span>}</div><MarkLegend role={role} /></div>
}

function MarkLegend({ role }: { role: PlayerId }) { return <div className="game-legend"><span><i className="p1">X</i>{role === 'p1' ? 'You' : 'Them'}</span><span><i className="p2">O</i>{role === 'p2' ? 'You' : 'Them'}</span></div> }

function ConnectFour({ session, role, onDrop, onEnd }: { session: GameSession; role: PlayerId; onDrop: (column: number) => void; onEnd: () => void }) {
  const state = session.data as ConnectData
  const winner = state.winner === 'draw' ? 'A draw! Nicely played.' : state.winner ? `${state.winner === role ? 'You' : 'They'} connected four!` : session.phase === 'finished' ? 'Your friend ended the game.' : state.turn === role ? 'Your turn — choose a column.' : 'Their turn — watch the board.'
  return <div className="game-content connect-content"><div className="game-statusline"><span>{winner}</span><span className={`disc-legend ${role}`}><i /> {role === 'p1' ? 'Coral' : 'Lilac'}</span></div><div className="connect-controls">{Array.from({ length: 7 }, (_, column) => <button key={column} onClick={() => onDrop(column)} disabled={session.phase !== 'playing' || Boolean(state.winner) || state.turn !== role || Boolean(state.board[0][column])} aria-label={`Drop in column ${column + 1}`}><ArrowUp size={13} /></button>)}</div><div className="connect-board">{state.board.flatMap((row, rowIndex) => row.map((cell, colIndex) => <span key={`${rowIndex}-${colIndex}`} className={`connect-slot ${cell ? `disc-${cell}` : ''} ${state.lastMove?.row === rowIndex && state.lastMove?.col === colIndex ? 'just-dropped' : ''}`} />))}</div><div className="game-resultline"><span className="game-hint">{session.phase === 'finished' ? 'This game has ended.' : state.winner ? 'Start another game to play again.' : state.turn === role ? 'Four in a row wins.' : 'They’re choosing a column.'}</span>{state.winner && <button className="small-game-action" onClick={onEnd}>Done</button>}</div><div className="connect-color-key"><span><i className="disc-p1" /> Player one</span><span><i className="disc-p2" /> Player two</span></div></div>
}

function RockPaperScissors({ session, role, onChoose, onNext, onEnd }: { session: GameSession; role: PlayerId; onChoose: (choice: 'rock' | 'paper' | 'scissors') => void; onNext: () => void; onEnd: () => void }) {
  const state = session.data as RpsData
  const opponent = role === 'p1' ? 'p2' : 'p1'
  const icons = { rock: '✊', paper: '✋', scissors: '✌️' }
  const result = state.winner ? state.winner === 'draw' ? 'It’s a tie overall!' : state.winner === role ? 'You win the best of three!' : 'Your friend takes this one.' : session.phase === 'finished' ? 'Your friend ended the game.' : state.lastResult ? state.lastResult === 'draw' ? 'This throw was a tie.' : state.lastResult === role ? 'You take the round!' : 'They take the round!' : state.commits[role] ? state.commits[opponent] ? 'Both choices are locked…' : 'Your choice is locked. Waiting…' : 'Choose without seeing their hand.'
  return <div className="game-content rps-content"><div className="rps-score"><div><small>YOU</small><b>{state.scores[role]}</b></div><span>ROUND {Math.min(state.round, 3)} / 3</span><div><small>THEM</small><b>{state.scores[opponent]}</b></div></div><div className="rps-hands"><span className={state.reveals[role] ? 'revealed' : ''}>{state.reveals[role] ? icons[state.reveals[role]!] : state.commits[role] ? '🔒' : '·'}</span><i>VS</i><span className={state.reveals[opponent] ? 'revealed' : ''}>{state.reveals[opponent] ? icons[state.reveals[opponent]!] : state.commits[opponent] ? '🔒' : '·'}</span></div><div className="rps-result">{state.error || result}</div>{session.phase === 'playing' && !state.winner && !state.lastResult && !state.commits[role] && <div className="rps-choices">{(['rock','paper','scissors'] as const).map((choice) => <button key={choice} onClick={() => onChoose(choice)} title={choice}><span>{icons[choice]}</span><small>{choice}</small></button>)}</div>}{session.phase === 'playing' && state.lastResult && !state.winner && <button className="small-game-action next-throw" onClick={onNext}>Next throw <ArrowUp size={13} /></button>}{(state.winner || session.phase === 'finished') && <button className="small-game-action next-throw" onClick={onEnd}>Finish game</button>}<div className="commit-note"><ShieldCheck size={13} /> Choices are committed before either is revealed.</div></div>
}

function WordleDuel({ session, role, onGuess, onEnd }: { session: GameSession; role: PlayerId; onGuess: (guess: string) => { ok: boolean; error: string }; onEnd: () => void }) {
  const state = session.data as WordleData
  const [draft, setDraft] = useState('')
  const [validation, setValidation] = useState('')
  useEffect(() => { setDraft(''); setValidation('') }, [session.gameId])
  function submit(event: FormEvent) {
    event.preventDefault()
    if (draft.length !== 5) { setValidation('Enter 5 letters to guess.'); return }
    const result = onGuess(draft)
    if (!result.ok) { setValidation(result.error); return }
    setDraft(''); setValidation('')
  }
  const status = state.winner ? state.winner === 'draw' ? 'A perfect tie.' : state.winner === role ? 'You solved it first!' : 'Your friend solved it first.' : state.solved ? 'You solved it — verifying the game.' : session.phase === 'finished' ? 'Your friend ended the game.' : state.pending ? 'Checking your guess…' : state.done ? 'You have used all six tries.' : 'Solve the same word before they do.'
  return <div className="game-content wordle-content"><div className="wordle-status"><span>{status}</span><span>{state.rows.length}/6</span></div><div className="wordle-duel-boards"><div className="wordle-side"><small>YOUR GRID</small><WordGrid rows={state.rows} draft={draft} /><span className="wordle-side-label">Your letters</span></div><div className="wordle-side opponent-side"><small>THEIR PROGRESS</small><ColorGrid progress={state.opponent} /><span className="wordle-side-label">Colors only</span></div></div>{session.phase === 'playing' && !state.done && !state.winner && <form className="wordle-entry" onSubmit={submit}><input value={draft} onChange={(event) => { setDraft(event.target.value.toLowerCase().replace(/[^a-z]/g, '').slice(0, 5)); setValidation('') }} placeholder="5-letter word" aria-label="Your 5-letter guess" disabled={state.pending} maxLength={5} /><button disabled={draft.length !== 5 || state.pending}><Check size={14} /> Guess</button></form>}{validation && <p className="wordle-validation">{validation}</p>}{state.error && <p className="wordle-validation">{state.error}</p>}{state.winner && <div className="wordle-finish"><span className="wordle-answer">{state.answer ?? (state.verified === null ? 'Revealing word…' : '?????')}</span><span className={state.verified ? 'verified-word' : 'unverified-word'}>{state.verified ? <><BadgeCheck size={13} /> Fair-play check passed</> : state.verified === false ? 'Commitment check failed' : 'Verifying the word…'}</span><button className="small-game-action" onClick={onEnd}>Done</button></div>}{session.phase === 'finished' && !state.winner && <button className="small-game-action" onClick={onEnd}>Finish game</button>}<p className="wordle-key">🟩 right letter, right place&nbsp; · &nbsp;🟨 right letter, different spot</p></div>
}

function WordGrid({ rows, draft }: { rows: WordleData['rows']; draft: string }) {
  return <div className="word-grid">{Array.from({ length: 6 }, (_, row) => Array.from({ length: 5 }, (_, col) => {
    const value = rows[row]
    const isDraft = row === rows.length && !value
    const letter = value?.letters[col] ?? (isDraft ? draft[col] : '') ?? ''
    const color = value?.colors[col] ?? ''
    return <span key={`${row}-${col}`} className={`word-cell ${color} ${isDraft && letter ? 'draft-letter' : ''}`}>{letter?.toUpperCase()}</span>
  }))}</div>
}

function ColorGrid({ progress }: { progress: WordleData['opponent'] }) {
  return <div className="word-grid color-grid">{Array.from({ length: 6 }, (_, row) => Array.from({ length: 5 }, (_, col) => <span key={`${row}-${col}`} className={`word-cell ${progress.colors[row]?.[col] ?? ''}`} aria-label={progress.colors[row]?.[col] ?? 'empty'} />))}</div>
}
