import { useEffect, useRef, useState, type FormEvent } from 'react'
import { io, type Socket } from 'socket.io-client'
import { ArrowLeft, Cast, MonitorPlay, PhoneOff, ScreenShare } from 'lucide-react'
import './space.css'
import { apiOrigin } from '../../api'
import { capVideoSenderBitrate } from '../../rtc'

type Signal = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; ownerId?: string }
const cleanCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

export default function SpacePage() {
  const params = new URLSearchParams(window.location.search)
  const [draft, setDraft] = useState(() => cleanCode(params.get('code') || ''))
  const [status, setStatus] = useState<'enter' | 'connecting' | 'ready' | 'error' | 'ended'>('enter')
  const [message, setMessage] = useState('Enter the six-character code shown in your call.')
  const [mode, setMode] = useState<'mirror' | 'share'>('mirror')
  const [sharing, setSharing] = useState(false)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const remoteVideo = useRef<HTMLVideoElement>(null)
  const localVideo = useRef<HTMLVideoElement>(null)
  const socketRef = useRef<Socket | null>(null)
  const peerRef = useRef<RTCPeerConnection | null>(null)
  const partnerPeerRef = useRef<RTCPeerConnection | null>(null)
  const partnerOwnerRef = useRef<string | null>(null)
  const shareSenders = useRef<RTCRtpSender[]>([])
  const partnerSenders = useRef<RTCRtpSender[]>([])
  const localStreamRef = useRef<MediaStream | null>(null)
  const serverEnded = useRef(false)
  const makingOffer = useRef(false)

  useEffect(() => {
    if (remoteVideo.current) remoteVideo.current.srcObject = remoteStream
    if (remoteVideo.current && remoteStream) void remoteVideo.current.play().catch(() => undefined)
    if (localVideo.current) localVideo.current.srcObject = localStream
  }, [localStream, remoteStream, status])

  useEffect(() => () => {
    socketRef.current?.disconnect()
    peerRef.current?.close()
    localStreamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  function connect(event?: FormEvent) {
    event?.preventDefault()
    const normalized = cleanCode(draft)
    if (normalized.length !== 6) { setMessage('Enter all six characters from the call screen.'); return }
    socketRef.current?.disconnect(); peerRef.current?.close(); partnerPeerRef.current?.close()
    serverEnded.current = false
    setStatus('connecting'); setMessage('Connecting to your call...')
    const socket = io(apiOrigin(), { auth: { spaceCode: normalized }, withCredentials: true, reconnection: false })
    socketRef.current = socket
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    peerRef.current = peer
    peer.onicecandidate = (event) => { if (event.candidate) socket.emit('space:signal', { candidate: event.candidate.toJSON() }) }
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') { setStatus('ready'); setMessage('Connected to your Stranger se Vc and Chat call.') }
      if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') setMessage('Reconnecting to the call...')
    }
    peer.ontrack = (event) => setRemoteStream(event.streams[0] ?? new MediaStream([event.track]))
    peer.onnegotiationneeded = async () => {
      if (makingOffer.current || peer.signalingState !== 'stable') return
      try {
        makingOffer.current = true
        await peer.setLocalDescription(await peer.createOffer())
        socket.emit('space:signal', { description: peer.localDescription! } satisfies Signal)
      } catch { setMessage('Could not establish the screen connection. Try reconnecting.') }
      finally { makingOffer.current = false }
    }
    socket.on('connect', () => { setStatus('connecting'); setMessage('Linking this screen to your call...') })
    socket.on('connect_error', (error) => { setStatus('error'); setMessage(error.message || 'That code is invalid or expired.') })
    socket.on('space:ready', () => { setStatus('ready'); setMessage('Choose how you want to use this screen.') })
    socket.on('space:ready', ({ turnCredentials }: { turnCredentials?: { urls?: string[]; username?: string; credential?: string } }) => {
      if (turnCredentials?.urls?.length) peer.setConfiguration({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: turnCredentials.urls, username: turnCredentials.username, credential: turnCredentials.credential }] })
    })
    socket.on('space:ended', () => { serverEnded.current = true; stopShare(); setStatus('ended'); setMessage('The call ended. This Space has been disconnected.'); peer.close() })
    socket.on('space:signal', (signal: Signal) => { void handleSignal(peer, socket, signal) })
    socket.on('space:peer-ready', ({ ownerId, turnCredentials }: { ownerId: string; turnCredentials?: { urls?: string[]; username?: string; credential?: string } }) => {
      partnerOwnerRef.current = ownerId
      const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
      if (turnCredentials?.urls?.length) iceServers.push({ urls: turnCredentials.urls, username: turnCredentials.username, credential: turnCredentials.credential })
      const partner = new RTCPeerConnection({ iceServers })
      partnerPeerRef.current?.close()
      partnerPeerRef.current = partner
      partner.onicecandidate = (event) => { if (event.candidate) socket.emit('space:peer-signal', { ownerId, candidate: event.candidate.toJSON() }) }
      partner.onnegotiationneeded = async () => {
        if (makingOffer.current || partner.signalingState !== 'stable') return
        try {
          makingOffer.current = true
          await partner.setLocalDescription(await partner.createOffer())
          socket.emit('space:peer-signal', { ownerId, description: partner.localDescription! } satisfies Signal)
        } catch { setMessage('Could not connect screen share to the other participant.') }
        finally { makingOffer.current = false }
      }
      localStreamRef.current?.getTracks().forEach((track) => { const sender = partner.addTrack(track, localStreamRef.current!); partnerSenders.current.push(sender); void capVideoSenderBitrate(sender) })
    })
    socket.on('space:peer-signal', (signal: Signal) => { const partner = partnerPeerRef.current; if (partner) void handleSignal(partner, socket, signal, 'space:peer-signal', partnerOwnerRef.current || undefined) })
    socket.on('space:peer-left', ({ ownerId }: { ownerId: string }) => { if (partnerOwnerRef.current === ownerId) { partnerPeerRef.current?.close(); partnerPeerRef.current = null; partnerOwnerRef.current = null; partnerSenders.current = [] } })
    socket.on('disconnect', (reason) => { if (reason !== 'io client disconnect' && !serverEnded.current) { setStatus('error'); setMessage('Space disconnected. Check the code and reconnect.') } })
  }

  useEffect(() => {
    if (cleanCode(params.get('code') || '').length !== 6) return
    const timer = window.setTimeout(() => connect(), 0)
    return () => window.clearTimeout(timer)
  }, [])

  async function handleSignal(peer: RTCPeerConnection, socket: Socket, signal: Signal, relayEvent = 'space:signal', ownerId?: string) {
    try {
      if (signal.description) {
        const collision = makingOffer.current || peer.signalingState !== 'stable'
        if (collision && signal.description.type === 'offer') await peer.setLocalDescription({ type: 'rollback' })
        await peer.setRemoteDescription(signal.description)
        if (signal.description.type === 'offer') {
          await peer.setLocalDescription(await peer.createAnswer())
          socket.emit(relayEvent, { ...(ownerId ? { ownerId } : {}), description: peer.localDescription! } satisfies Signal)
        }
      } else if (signal.candidate) await peer.addIceCandidate(signal.candidate).catch(() => undefined)
    } catch { setMessage('Could not finish connecting. Please try again.') }
  }

  async function startShare() {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      const peer = peerRef.current
      if (!peer) { stream.getTracks().forEach((track) => track.stop()); return }
      localStreamRef.current = stream
      setMode('share'); setSharing(true); setLocalStream(stream); setMessage('Screen shared directly with the other participant.')
      socketRef.current?.emit('space:mode', { mode: 'share' })
      for (const track of stream.getTracks()) {
        const shareSender = peer.addTrack(track, stream)
        shareSenders.current.push(shareSender)
        void capVideoSenderBitrate(shareSender)
        const partner = partnerPeerRef.current
        if (partner) { const partnerSender = partner.addTrack(track, stream); partnerSenders.current.push(partnerSender); void capVideoSenderBitrate(partnerSender) }
      }
      stream.getVideoTracks()[0].onended = stopShare
    } catch { setMessage('Screen sharing was cancelled or unavailable on this device.') }
  }

  function stopShare() {
    const peer = peerRef.current
    shareSenders.current.forEach((sender) => { try { if (peer) peer.removeTrack(sender) } catch { /* The call may already be closed. */ } })
    shareSenders.current = []
    partnerSenders.current.forEach((sender) => { try { if (partnerPeerRef.current) partnerPeerRef.current.removeTrack(sender) } catch { /* The second peer may already be closed. */ } })
    partnerSenders.current = []
    localStreamRef.current?.getTracks().forEach((track) => { track.onended = null; track.stop() })
    localStreamRef.current = null
    setLocalStream(null); setSharing(false)
    if (!serverEnded.current) setMessage('Call mirror is ready.')
    socketRef.current?.emit('space:share-stop')
    socketRef.current?.emit('space:mode', { mode: 'mirror' })
    setMode('mirror')
  }

  function leave() {
    stopShare()
    socketRef.current?.disconnect(); peerRef.current?.close(); partnerPeerRef.current?.close()
    socketRef.current = null; peerRef.current = null
    partnerPeerRef.current = null; partnerOwnerRef.current = null
    setStatus('enter'); setMessage('Enter the six-character code shown in your call.')
    setRemoteStream(null)
    window.history.replaceState({}, '', '/space')
  }

  return <main className={`space-page ${status === 'ready' ? 'is-connected' : ''}`}>
    <header className="space-topbar"><a href="/" className="space-brand" onClick={(event) => { event.preventDefault(); window.location.assign('/') }}><span className="brand-mark"><span /><span /><span /></span><span className="brand-name">Stranger se Vc and Chat</span></a><span className="space-device-label"><Cast size={15} /> SECOND SCREEN</span></header>
    {status === 'enter' || status === 'error' || status === 'ended' ? <section className="space-entry"><div className="space-entry-icon"><MonitorPlay size={30} /></div><span className="space-eyebrow">STRANGER SE VC AND CHAT SPACE</span><h1>Bring your call<br /><em>to the big screen.</em></h1><p>{message}</p><form onSubmit={connect}><label htmlFor="space-code">SPACE CODE</label><input id="space-code" autoComplete="one-time-code" inputMode="text" maxLength={6} placeholder="ABC123" value={draft} onChange={(event) => setDraft(cleanCode(event.target.value))} /><button type="submit" disabled={cleanCode(draft).length !== 6}>Connect screen <span>↗</span></button></form><small className="space-private"><PhoneOff size={12} /> Your screen connects directly to your call. Codes expire in 10 minutes.</small></section> : status === 'connecting' ? <section className="space-waiting"><div className="space-spinner" /><h1>Joining your call...</h1><p>{message}</p><button onClick={leave}><ArrowLeft size={15} /> Cancel</button></section> : <section className="space-connected">
      <div className={`space-video-wrap ${mode === 'share' ? 'show-local' : ''}`}><video ref={remoteVideo} autoPlay playsInline muted className="space-remote-video" />{localStream && <video ref={localVideo} autoPlay playsInline muted className="space-local-video" />}{mode === 'mirror' && <div className="space-video-overlay"><span className="space-live-dot" /> LIVE FROM YOUR CALL</div>}</div>
      <div className="space-controls"><div className="space-mode-copy"><span className="space-eyebrow">YOUR SECOND SCREEN</span><h1>{mode === 'mirror' ? 'Call mirror' : 'Screen share'}</h1><p>{mode === 'mirror' ? "Your friend's video, on a bigger screen." : 'Your selected screen is shared in the call.'}</p></div><div className="space-actions">{sharing ? <button className="space-stop" onClick={stopShare}><PhoneOff size={16} /> Stop sharing</button> : <button className="space-share" onClick={() => void startShare()}><ScreenShare size={17} /> Share this screen</button>}<button className="space-leave" onClick={leave}><ArrowLeft size={15} /> Disconnect</button></div></div>
      <span className="space-status"><span /> {message}</span>
    </section>}
  </main>
}
