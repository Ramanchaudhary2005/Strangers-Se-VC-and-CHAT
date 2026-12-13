import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, AudioLines, Camera, CameraOff, CircleHelp, Gamepad2, Heart, LockKeyhole, MessageCircle, Mic, MicOff, MonitorUp, MoreHorizontal, PhoneOff, RefreshCw, Send, ShieldAlert, ShieldCheck, Sparkles, Video, Volume2, X, Zap } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { usePreferences, ChatMode } from './store'
import { useSocket } from './socket'
import { MatchPayload } from './callTypes'
import { useWebRTC } from './useWebRTC'
import MiniGameDrawer, { GameInviteBanner } from './MiniGameDrawer'
import { useMiniGames } from './useMiniGames'
import { useSpaceBridge } from './useSpaceBridge'
import { useSpacePartner } from './useSpacePartner'
import type { PlayerId } from '@strangerly/shared'
import { apiFetch } from './api'

type Props = { navigate: (path: string) => void; initialMatch: MatchPayload | null; onMatch: (match: MatchPayload | null) => void }
const modeItems: { id: ChatMode; label: string; Icon: typeof Video }[] = [
  { id: 'video', label: 'Video', Icon: Video }, { id: 'voice', label: 'Voice', Icon: AudioLines }, { id: 'text', label: 'Text', Icon: MessageCircle },
]

export default function ChatRoom({ navigate, initialMatch, onMatch }: Props) {
  const { socket, connected } = useSocket()
  const { mode, setMode } = usePreferences()
  const [match, setMatch] = useState<MatchPayload | null>(initialMatch)
  const [searching, setSearching] = useState(!initialMatch)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [spaceOpen, setSpaceOpen] = useState(false)
  const [spaceCreating, setSpaceCreating] = useState(false)
  const [spaceCode, setSpaceCode] = useState('')
  const [spaceError, setSpaceError] = useState('')
  const [reportReason, setReportReason] = useState<'nudity' | 'harassment' | 'underage' | 'spam'>('harassment')
  const [friendRequested, setFriendRequested] = useState(false)
  const [revealByDefault, setRevealByDefault] = useState(() => localStorage.getItem('strangerly-reveal-video') === 'true')
  const [revealed, setRevealed] = useState(() => localStorage.getItem('strangerly-reveal-video') === 'true')
  const [draft, setDraft] = useState('')
  const [callStarted, setCallStarted] = useState(Date.now())
  const [duration, setDuration] = useState('00:00')
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [skipNote, setSkipNote] = useState('')
  const remoteVideo = useRef<HTMLVideoElement>(null)
  const localVideo = useRef<HTMLVideoElement>(null)
  const remoteAudio = useRef<HTMLAudioElement>(null)
  const spaceShareVideo = useRef<HTMLVideoElement>(null)
  const spaceShareAudio = useRef<HTMLAudioElement>(null)
  const buzzInterval = useRef<number | null>(null)
  const call = useWebRTC(socket, match, mode)
  const spaceBridge = useSpaceBridge(socket, match, call.remoteStream)
  const spacePartnerStream = useSpacePartner(socket, match)
  const playerRole: PlayerId = match?.partnerMeta.isInitiator ? 'p1' : 'p2'
  const games = useMiniGames({ matchId: match?.roomId ?? null, role: playerRole, sendGameEvent: call.sendGameEvent, subscribeGameMessages: call.subscribeGameMessages })
  const connectionLabel = useMemo(() => {
    if (!connected) return 'Reconnecting'
    if (call.connectionState === 'connected') return 'Connected'
    if (call.connectionState === 'failed' || call.connectionState === 'disconnected') return 'Reconnecting'
    return 'Connecting'
  }, [connected, call.connectionState])

  useEffect(() => () => { if (buzzInterval.current !== null) window.clearInterval(buzzInterval.current) }, [])

  useEffect(() => {
    if (!socket) return
    const onFound = (payload: MatchPayload) => { setMatch(payload); onMatch(payload); setSearching(false); setCallStarted(Date.now()); setRevealed(revealByDefault); setAudioBlocked(false) }
    const onEnded = (payload: { reason?: string; requeued?: boolean }) => {
      call.cleanUp()
      setMatch(null); onMatch(null)
      if (payload.reason === 'next' && payload.requeued) setSearching(true)
      else { setSearching(false); navigate('/') }
    }
    socket.on('match:found', onFound)
    socket.on('call:ended', onEnded)
    if (!initialMatch) socket.emit('call:resume', (response: { active?: boolean; match?: MatchPayload }) => {
      if (response?.active && response.match) onFound(response.match)
      else if (!response?.active) setSearching(false)
    })
    return () => { socket.off('match:found', onFound); socket.off('call:ended', onEnded) }
  }, [socket, initialMatch, onMatch, navigate, call.cleanUp, revealByDefault])

  useEffect(() => { if (initialMatch) { setMatch(initialMatch); setSearching(false) } }, [initialMatch])
  useEffect(() => { setSpaceCode(''); setSpaceError(''); setSpaceOpen(false) }, [match?.roomId])
  useEffect(() => { if (localVideo.current) localVideo.current.srcObject = call.localStream }, [call.localStream])
  useEffect(() => {
    if (remoteVideo.current) remoteVideo.current.srcObject = call.remoteStream
    if (remoteAudio.current) remoteAudio.current.srcObject = call.remoteStream
    if (remoteVideo.current) void remoteVideo.current.play().catch(() => undefined)
    if (remoteAudio.current) void remoteAudio.current.play().then(() => setAudioBlocked(false)).catch(() => setAudioBlocked(true))
  }, [call.remoteStream, call.activeMode])
  useEffect(() => {
    if (spaceShareVideo.current) spaceShareVideo.current.srcObject = spacePartnerStream
    if (spaceShareAudio.current) spaceShareAudio.current.srcObject = spacePartnerStream
  }, [spacePartnerStream])
  useEffect(() => {
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.floor((Date.now() - callStarted) / 1000))
      setDuration(`${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [callStarted])

  function nextPerson() {
    setSkipNote('')
    socket?.timeout(5000).emit('call:next', (error: Error | null, response: { ok?: boolean; message?: string } | undefined) => {
      if (error || !response?.ok) { setSkipNote(response?.message || 'Could not skip yet. Please try again.'); return }
      call.cleanUp()
      setMatch(null); onMatch(null); setSearching(true)
    })
  }
  function startBuzz() {
    if (buzzInterval.current !== null) return
    call.sendBuzz('start')
    buzzInterval.current = window.setInterval(() => call.sendBuzz('start'), 1000)
  }
  function stopBuzz() {
    if (buzzInterval.current !== null) window.clearInterval(buzzInterval.current)
    buzzInterval.current = null
    call.sendBuzz('end')
  }
  function endCall() {
    call.cleanUp()
    socket?.emit(match ? 'call:end' : 'match:cancel')
    setMatch(null); onMatch(null); setSearching(false); navigate('/')
  }
  function sendMessage(event: FormEvent) {
    event.preventDefault()
    if (!draft.trim()) return
    call.sendMessage(draft)
    setDraft('')
  }
  function selectMode(next: ChatMode) {
    setMode(next)
    void call.switchMode(next)
  }
  function toggleRevealPreference() {
    const value = !revealByDefault
    setRevealByDefault(value)
    localStorage.setItem('strangerly-reveal-video', String(value))
    if (value) setRevealed(true)
  }
  function reportAndBlock() {
    socket?.emit('safety:report', { reason: reportReason })
    call.cleanUp(); setMatch(null); onMatch(null); setSearching(false); setReportOpen(false); setSettingsOpen(false); navigate('/')
  }
  async function createSpaceCode() {
    setSpaceCreating(true); setSpaceError('')
    try {
      const deviceToken = localStorage.getItem('strangerly-device-token')
      const response = await apiFetch('/api/space/create', { method: 'POST', headers: deviceToken ? { Authorization: `Bearer ${deviceToken}` } : {} })
      const result = await response.json() as { code?: string; message?: string }
      if (!response.ok || !result.code) throw new Error(result.message || 'Could not create a Space code.')
      setSpaceCode(result.code)
    } catch (error) { setSpaceError(error instanceof Error ? error.message : 'Could not create a Space code.') }
    finally { setSpaceCreating(false) }
  }
  function enableRemoteAudio() { void remoteAudio.current?.play().then(() => setAudioBlocked(false)).catch(() => setAudioBlocked(true)) }

  if (searching) return <div className="chat-app"><ChatHeader onBack={endCall} online={connected} />
    <main className="search-view"><div className="search-orbit"><span /><span /><span /><div className="search-orbit-center"><Sparkles size={23} /></div></div><p className="chat-kicker">A GOOD CONVERSATION IS CLOSE</p><h1>{connected ? 'Finding your person.' : 'Reconnectingâ€¦'}</h1><p className="search-copy">Weâ€™re looking for someone whoâ€™s ready to meet you, too.</p><div className="search-detail"><span className="search-pulse" />{connected ? 'Your place in the queue is saved' : 'Restoring your connection'}</div><button className="search-cancel" onClick={endCall}><ArrowLeft size={15} /> Back to setup</button></main>
  </div>

  if (!match) return <div className="chat-app"><ChatHeader onBack={() => navigate('/')} online /><main className="search-view"><div className="offline-symbol"><RefreshCw size={23} /></div><p className="chat-kicker">CALL ENDED</p><h1>Thatâ€™s a wrap.</h1><p className="search-copy">Start a new conversation whenever youâ€™re ready.</p><button className="room-main-action" onClick={() => navigate('/')}>Back to Stranger se Vc and Chat</button></main></div>

  return <div className="chat-app">
    <header className="chat-topbar"><a className="brand" href="/" onClick={(event) => { event.preventDefault(); endCall() }}><span className="brand-mark"><span /><span /><span /></span><span className="brand-name">Stranger se Vc and Chat</span></a><div className="chat-top-center"><span className="call-live"><span /> LIVE</span><span className="call-timer">{duration}</span><span className="top-separator" /><span className="call-status"><span className={`call-status-dot ${connectionLabel === 'Connected' ? 'ok' : ''}`} />{connectionLabel}</span></div><button className="chat-settings" onClick={() => setSettingsOpen(true)}><MoreHorizontal size={19} /><span>Settings</span></button></header>
    <main className="call-layout">
      <section className="call-main">
        <div className="mode-tabs" role="group" aria-label="Switch call mode">{modeItems.map(({ id, label, Icon }) => <button key={id} className={call.activeMode === id ? 'active' : ''} onClick={() => selectMode(id)}><Icon size={14} />{label}</button>)}<span className="mode-tabs-tip">Switch modes anytime</span></div>
        <div className={`call-stage ${call.activeMode === 'text' ? 'text-stage' : ''} ${call.buzzing ? 'buzzing' : ''}`}>
          {call.activeMode === 'video' && call.remoteStream?.getVideoTracks().length ? <><video ref={remoteVideo} autoPlay playsInline muted className={`remote-video ${revealed ? '' : 'blur-2xl'}`} />{!revealed && <div className="reveal-overlay"><div className="reveal-lock"><LockKeyhole size={17} /></div><p>A new face, when youâ€™re ready.</p><button onClick={() => setRevealed(true)}>Tap to reveal <span>â†—</span></button><small>Take your time. Youâ€™re in control.</small></div>}</> : <div className="partner-placeholder"><div className={`partner-orb ${call.connectionState === 'connected' ? 'has-connected' : ''}`}><span className="partner-orb-inner">{call.activeMode === 'text' ? <MessageCircle size={30} /> : call.activeMode === 'voice' ? <AudioLines size={31} /> : <Video size={29} />}</span><span className="partner-orbit orbit-one" /><span className="partner-orbit orbit-two" /></div><p>{call.activeMode === 'text' ? 'Your conversation starts here' : call.connectionState === 'connected' ? 'Theyâ€™re here with you' : 'Making a connectionâ€¦'}</p><small>{call.activeMode === 'text' ? 'Say hello in the chat' : 'Your new friend is joining'}</small></div>}
          <audio ref={remoteAudio} autoPlay playsInline className="visually-hidden" />
          {spacePartnerStream && <><video ref={spaceShareVideo} autoPlay playsInline muted className="space-partner-screen" /><audio ref={spaceShareAudio} autoPlay playsInline className="visually-hidden" /></>}
          {call.activeMode === 'video' && call.localStream?.getVideoTracks().length ? <div className="local-preview"><video ref={localVideo} autoPlay playsInline muted /><span>You</span>{!call.cameraOn && <div className="local-camera-off"><CameraOff size={16} /></div>}</div> : call.localStream && <video ref={localVideo} autoPlay playsInline muted className="visually-hidden" />}
          <div className="stage-caption"><span className="stage-interests"><Sparkles size={13} />{match.partnerMeta.sharedInterests.length ? match.partnerMeta.sharedInterests.slice(0, 3).join(' Â· ') : 'A new conversation'}</span>{match.partnerMeta.approximateDistance && <span className="stage-distance">{match.partnerMeta.approximateDistance} away</span>}</div>
          {call.mediaMessage && <div className="media-notice"><CircleHelp size={14} />{call.mediaMessage}</div>}
          {skipNote && <div className="media-notice skip-notice" role="status">{skipNote}</div>}
          {audioBlocked && <button className="enable-audio" onClick={enableRemoteAudio}><Volume2 size={14} /> Tap to enable sound</button>}
        </div>
        <div className="call-control-row">
          <button className="call-control space-toolbar-button" onClick={() => { setSpaceOpen(true); if (!spaceCode) void createSpaceCode() }} aria-label="Open Stranger se Vc and Chat Space"><MonitorUp size={18} /><small>Space</small></button>
          <button className="call-control buzz-button" onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); startBuzz() }} onPointerUp={stopBuzz} onPointerCancel={stopBuzz} onLostPointerCapture={stopBuzz} onContextMenu={(event) => event.preventDefault()} aria-label="Press and hold to Buzz"><Zap size={18} /><small>Hold to Buzz</small></button>
          {call.activeMode !== 'text' && <><button className={`call-control ${call.muted ? 'control-disabled' : ''}`} onClick={call.toggleMute} aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'}>{call.muted ? <MicOff size={18} /> : <Mic size={18} />}<small>{call.muted ? 'Unmute' : 'Mute'}</small></button>{call.activeMode === 'video' && <><button className={`call-control ${!call.cameraOn ? 'control-disabled' : ''}`} onClick={call.toggleCamera} aria-label={call.cameraOn ? 'Turn camera off' : 'Turn camera on'}>{call.cameraOn ? <Camera size={18} /> : <CameraOff size={18} />}<small>Camera</small></button><button className="call-control" onClick={() => void call.flipCamera()} aria-label="Flip camera"><RefreshCw size={18} /><small>Flip</small></button></>}</>}
          <button className="next-button" onClick={nextPerson}><RefreshCw size={16} /> Next</button>
          <button className="end-button" onClick={endCall}><PhoneOff size={17} /><span>End</span></button>
        </div>
        <div className="call-trust"><ShieldCheck size={13} /> No profiles, no pressure. Leave whenever you like.<button className="keep-touch" onClick={() => socket?.emit('friend:keep', (result: { ok?: boolean; waiting?: boolean }) => setFriendRequested(Boolean(result?.ok)))} disabled={friendRequested}><Heart size={13} />{friendRequested ? 'Request sent' : 'Keep in touch'}</button></div>
      </section>

      <aside className="chat-panel">{games.open ? <MiniGameDrawer session={games.session} role={playerRole} outgoingInvite={games.outgoingInvite} notice={games.notice} onInvite={games.inviteGame} onClose={games.closeGame} onEnd={games.endGame} onClearNotice={games.clearNotice} onTicMove={games.playTic} onTicRematch={games.rematchTic} onConnectDrop={games.dropConnect} onRpsChoose={games.chooseRps} onRpsNext={games.nextRpsRound} onWordGuess={games.guessWord} /> : <ConversationPanel call={call} draft={draft} setDraft={setDraft} onSend={sendMessage} onTyping={call.sendTyping} onOpenGames={() => games.setOpen(true)} activeGame={Boolean(games.session && games.session.phase !== 'finished')} />}</aside>
    </main>
    <GameInviteBanner invite={games.incomingInvite} onAccept={() => games.answerInvite(true)} onDecline={() => games.answerInvite(false)} />
    {settingsOpen && <div className="settings-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}><section className="call-settings"><div className="settings-heading"><div><span className="chat-kicker">YOUR CALL, YOUR CHOICE</span><h2>Call settings</h2></div><button className="settings-close" onClick={() => setSettingsOpen(false)}><X size={18} /></button></div><div className="setting-line"><div><b>Reveal video automatically</b><small>New faces appear clear when a match starts</small></div><button className={`switch ${revealByDefault ? 'on' : ''}`} onClick={toggleRevealPreference} aria-label="Toggle automatic video reveal"><span /></button></div><div className="settings-safety"><ShieldCheck size={17} /><p>Tap Next or End at any time. Youâ€™re always in control of this conversation.</p></div><button className="block-person" onClick={() => { setSettingsOpen(false); setReportOpen(true) }}><ShieldAlert size={15} /> Report &amp; Block</button></section></div>}
    {reportOpen && <div className="settings-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false) }}><section className="call-settings" role="dialog" aria-modal="true"><div className="settings-heading"><div><span className="chat-kicker">HELP KEEP STRANGER SE VC AND CHAT SAFE</span><h2>Report &amp; Block</h2></div><button className="settings-close" onClick={() => setReportOpen(false)} aria-label="Close report dialog"><X size={18} /></button></div><p className="report-copy">Choose the closest reason. This person will be blocked from matching with you.</p><div className="report-reasons">{([['nudity','Nudity / Explicit'],['harassment','Harassment'],['underage','Underage'],['spam','Spam']] as const).map(([value,label]) => <label key={value}><input type="radio" name="report-reason" checked={reportReason === value} onChange={() => setReportReason(value)} />{label}</label>)}</div><button className="block-person" onClick={reportAndBlock}><ShieldAlert size={15} /> Submit report &amp; end call</button></section></div>}
    {spaceOpen && <div className="settings-shade" onMouseDown={(event) => { if (event.target === event.currentTarget) setSpaceOpen(false) }}><section className="call-settings space-code-modal" role="dialog" aria-modal="true"><div className="settings-heading"><div><span className="chat-kicker">A SECOND SCREEN FOR THIS CALL</span><h2>Stranger se Vc and Chat Space</h2></div><button className="settings-close" onClick={() => setSpaceOpen(false)} aria-label="Close Space dialog"><X size={18} /></button></div>{spaceBridge.connected && <p className="space-connected-note"><span /> Space is connected to this call.</p>}{spaceCode ? <><div className="space-qr"><QRCodeSVG value={`${window.location.origin}/space?code=${spaceCode}`} size={184} level="M" includeMargin /></div><div className="space-code-value">{spaceCode}</div><p className="space-modal-copy">Scan to open this call on a laptop, tablet, or TV. You can also enter the code at <b>{window.location.host}/space</b>.</p></> : <p className="space-modal-copy">{spaceError || (spaceCreating ? 'Creating your secure Space codeâ€¦' : 'Create a code to pair another screen.')}</p>}{spaceError && <p className="pass-error">{spaceError}</p>}<button className="modal-primary" disabled={spaceCreating} onClick={() => void createSpaceCode()}>{spaceCode ? 'Create a new code' : 'Try again'}</button><p className="modal-foot"><LockKeyhole size={12} /> Codes expire in 10 minutes and disconnect when the call ends.</p></section></div>}
  </div>
}

function ConversationPanel({ call, draft, setDraft, onSend, onTyping, onOpenGames, activeGame }: {
  call: ReturnType<typeof useWebRTC>
  draft: string
  setDraft: (value: string) => void
  onSend: (event: FormEvent) => void
  onTyping: () => void
  onOpenGames: () => void
  activeGame: boolean
}) {
  return <><div className="chat-panel-head"><div><span className="chat-kicker">YOUR CONVERSATION</span><h2>Say hello <span>âœ³</span></h2></div><span className={`channel-state ${call.dataReady ? 'ready' : ''}`}><span />{call.dataReady ? 'Connected' : 'Starting chat'}</span></div><div className="message-list" aria-live="polite">{call.messages.length === 0 && <div className="conversation-empty"><div className="empty-bubble"><MessageCircle size={20} /></div><b>First words are easy.</b><p>A simple hello is a lovely place to start.</p><button className="suggested-greeting" onClick={() => call.sendMessage('Hey! Howâ€™s your day going?')}>â€œHey! Howâ€™s your day going?â€ <span>â†—</span></button></div>}{call.messages.map((message) => <div className={`message-row ${message.from === 'me' ? 'mine' : ''}`} key={message.id}><div className={`message-bubble ${message.kind === 'game' ? 'game-bubble' : ''}`}>{message.kind === 'game' && <Gamepad2 size={13} />}{message.text}</div><small>{message.from === 'me' ? 'You' : 'Stranger'} Â· {new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>)}{call.typing && <div className="typing-row"><span /><span /><span /> typingâ€¦</div>}</div><form className="chat-compose" onSubmit={onSend}><input value={draft} onChange={(event) => { setDraft(event.target.value); onTyping() }} placeholder="Write a messageâ€¦" maxLength={500} aria-label="Write a message" /><button type="submit" disabled={!draft.trim()} aria-label="Send message"><Send size={16} /></button></form><button className={`game-invite ${activeGame ? 'game-active' : ''}`} onClick={onOpenGames}><Gamepad2 size={14} /><span>{activeGame ? 'Return to your mini game' : 'Invite them to a mini game'}</span><span className="game-arrow">â†—</span></button><div className="chat-panel-foot"><LockKeyhole size={12} /> Messages stay between you two.</div></>
}

function ChatHeader({ onBack, online }: { onBack: () => void; online: boolean }) {
  return <header className="chat-topbar simple"><a className="brand" href="/" onClick={(event) => { event.preventDefault(); onBack() }}><span className="brand-mark"><span /><span /><span /></span><span className="brand-name">Stranger se Vc and Chat</span></a><span className="chat-status-mini"><span className={online ? '' : 'offline'} />{online ? 'Youâ€™re in the queue' : 'Reconnecting'}</span><button className="chat-settings" onClick={onBack}><ArrowLeft size={16} /><span>Back</span></button></header>
}
