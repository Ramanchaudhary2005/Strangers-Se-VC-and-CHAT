export const GAME_TYPES = Object.freeze(['tic-tac-toe', 'connect-four', 'rock-paper-scissors', 'wordle-duel'])
export const WORD_BANK = Object.freeze([
  'apple','awake','beach','begin','black','blame','brave','bread','brick','bring','broad','brown','cabin','cable','candy','carry','catch','cause','chain','chair','charm','chase','check','chess','chief','child','choice','clean','clear','click','clock','cloud','coach','coast','color','could','count','craft','cream','dance','debut','delay','dream','drink','earth','enjoy','entry','every','faith','false','fancy','field','final','flame','floor','focus','force','frame','fresh','front','fruit','glass','globe','grace','grade','grand','green','group','guess','happy','heart','honey','house','human','ideal','image','index','input','issue','juice','knife','known','laugh','learn','light','limit','lucky','magic','major','match','maybe','metal','might','money','month','motor','mount','mouse','music','never','night','noise','north','novel','nurse','ocean','offer','often','order','other','paint','paper','party','peace','phone','photo','piece','place','plant','plate','point','power','press','pride','prime','print','prize','queen','quick','quiet','quite','radio','raise','reach','ready','reply','right','river','round','royal','scale','scene','scope','score','sense','serve','shade','shake','share','sharp','shift','shine','shirt','short','sight','skill','sleep','smile','sound','south','space','spare','speak','speed','spend','sport','stand','start','state','steam','steel','still','stone','store','story','style','sweet','table','teach','thank','their','there','these','thing','think','those','three','throw','today','topic','total','touch','tower','track','trade','train','treat','trust','truth','twice','under','union','until','usual','value','video','visit','voice','waste','watch','water','where','which','while','white','whole','woman','world','worry','worth','would','write','young'
])

export const GameEngine = Object.freeze({
  protocol: 'strangerly.game.v1',
  makeMessage({ gameId, game, sender, event, seq, payload = {} }) {
    return { protocol: 'strangerly.game.v1', gameId, game, sender, event, seq, sentAt: Date.now(), payload }
  },
  isMessage(value) {
    return Boolean(value && typeof value === 'object' && value.protocol === 'strangerly.game.v1' && typeof value.gameId === 'string' && value.gameId.length <= 80 && GAME_TYPES.includes(value.game) && (value.sender === 'p1' || value.sender === 'p2') && typeof value.event === 'string' && value.event.length <= 40 && Number.isInteger(value.seq) && value.seq >= 0 && value.payload && typeof value.payload === 'object' && !Array.isArray(value.payload))
  },
})

export function otherPlayer(player) { return player === 'p1' ? 'p2' : 'p1' }
export function createTicState(first = 'p1') { return { board: Array(9).fill(null), turn: first, starter: first, winner: null } }
export function ticWinner(board) {
  for (const [a,b,c] of [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]]) if (board[a] && board[a] === board[b] && board[b] === board[c]) return board[a]
  return board.every(Boolean) ? 'draw' : null
}
export function playTicMove(state, cell, player) {
  if (state.winner || state.turn !== player || !Number.isInteger(cell) || cell < 0 || cell > 8 || state.board[cell]) return state
  const board = state.board.slice(); board[cell] = player
  const winner = ticWinner(board)
  return { board, turn: otherPlayer(player), starter: state.starter, winner }
}

export function createConnectState(first = 'p1') { return { board: Array.from({ length: 6 }, () => Array(7).fill(null)), turn: first, winner: null, lastMove: null } }
export function connectWinner(board) {
  const rows = board.length, cols = board[0]?.length ?? 0
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const player = board[r][c]; if (!player) continue
    for (const [dr,dc] of [[0,1],[1,0],[1,1],[1,-1]]) {
      let length = 1
      for (let step = 1; step < 4; step++) if (board[r + dr * step]?.[c + dc * step] === player) length++; else break
      if (length === 4) return player
    }
  }
  return board.every((row) => row.every(Boolean)) ? 'draw' : null
}
export function playConnectMove(state, col, player) {
  if (state.winner || state.turn !== player || !Number.isInteger(col) || col < 0 || col > 6) return state
  let row = -1
  for (let index = state.board.length - 1; index >= 0; index--) if (!state.board[index][col]) { row = index; break }
  if (row < 0) return state
  const board = state.board.map((cells) => cells.slice()); board[row][col] = player
  return { board, turn: otherPlayer(player), winner: connectWinner(board), lastMove: { row, col } }
}

export function scoreWord(answer, guess) {
  const result = Array(5).fill('absent'), remaining = {}
  for (let i = 0; i < 5; i++) if (guess[i] === answer[i]) result[i] = 'correct'; else remaining[answer[i]] = (remaining[answer[i]] ?? 0) + 1
  for (let i = 0; i < 5; i++) if (result[i] !== 'correct' && remaining[guess[i]] > 0) { result[i] = 'present'; remaining[guess[i]]-- }
  return result
}
export function isValidWord(word) { return typeof word === 'string' && word.length === 5 && WORD_BANK.includes(word.toLowerCase()) }
export function rpsResult(a, b) {
  if (a === b) return 'draw'
  return ({ rock: 'scissors', paper: 'rock', scissors: 'paper' })[a] === b ? 'p1' : 'p2'
}
