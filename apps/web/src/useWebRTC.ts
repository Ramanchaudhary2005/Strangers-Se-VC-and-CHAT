import { useCallback, useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { GameEngine, type GameEnvelope } from '@strangerly/shared'
import { ChatMessage, MatchPayload } from './callTypes'
import { ChatMode } from './store'
import { capVideoSenderBitrate } from './rtc'

function makePeer(match: MatchPayload) { return new RTCPeerConnection({ iceServers: match.turnCredentials }) }

export function useWebRTC(socket: Socket | null, match: MatchPayload | null, initialMode: ChatMode) {
  const peerRef = useRef<RTCPeerConnection | null>(null)
  const localRef = useRef<MediaStream | null>(null)
  const remoteRef = useRef<MediaStream | null>(null)
  const channelRef = useRef<RTCDataChannel | null>(null)
  const pendingCandidates = useRef<RTCIceCandidateInit[]>([])
  const initiatorRef = useRef(false)
  const makingOffer = useRef(false)
  const politeRef = useRef(false)
  const ignoreOffer = useRef(false)
  const initialModeRef = useRef(initialMode)
  const facingRef = useRef<'user' | 'environment'>('user')
  const localCandidates = useRef<RTCIceCandidateInit[]>([])
  const localSignalReady = useRef(false)
  const gameListeners = useRef(new Set<(message: GameEnvelope) => void>())
  const lastBuzzAt = useRef(0)
  const buzzTimer = useRef<number | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [typing, setTyping] = useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [mediaMessage, setMediaMessage] = useState('')
  const [connectionState, setConnectionState] = useState<RTCPeerConnectionState | 'new'>('new')
  const [muted, setMuted] = useState(false)
  const [cameraOn, setCameraOn] = useState(true)
  const [activeMode, setActiveMode] = useState(initialMode)
  const [buzzing, setBuzzing] = useState(false)

  const cleanUp = useCallback(() => {
    channelRef.current?.close()
    channelRef.current = null
    peerRef.current?.close()
    peerRef.current = null
    localRef.current?.getTracks().forEach((track) => track.stop())
    localRef.current = null
    remoteRef.current = null
    pendingCandidates.current = []
    localCandidates.current = []
    localSignalReady.current = false
    if (buzzTimer.current !== null) window.clearTimeout(buzzTimer.current)
    buzzTimer.current = null
    setBuzzing(false)
    setLocalStream(null); setRemoteStream(null); setMessages([]); setTyping(false); setDataReady(false); setConnectionState('new')
    setMuted(false); setCameraOn(true); setMediaMessage('')
  }, [])

  const sendSignal = useCallback((event: 'rtc:offer' | 'rtc:answer' | 'rtc:ice-candidate', payload: unknown) => socket?.emit(event, payload), [socket])

  const attachChannel = useCallback((channel: RTCDataChannel) => {
    channelRef.current = channel
    channel.onopen = () => setDataReady(true)
    channel.onclose = () => setDataReady(false)
    channel.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as { type?: string; text?: string; game?: string; phase?: string }
        if (message.type === 'game-protocol' && GameEngine.isMessage((message as { envelope?: unknown }).envelope)) {
          const envelope = (message as { envelope: GameEnvelope }).envelope
          gameListeners.current.forEach((listener) => listener(envelope))
        }
        if (message.type === 'typing') { setTyping(true); window.setTimeout(() => setTyping(false), 1400) }
        if (message.type === 'buzz' && (message.phase === 'start' || message.phase === 'end')) {
          if (message.phase === 'end') setBuzzing(false)
          else if (Date.now() - lastBuzzAt.current >= 900) {
            lastBuzzAt.current = Date.now()
            if ('vibrate' in navigator) navigator.vibrate([120, 60, 120])
            setBuzzing(true)
            if (buzzTimer.current !== null) window.clearTimeout(buzzTimer.current)
            buzzTimer.current = window.setTimeout(() => setBuzzing(false), 450)
          }
        }
        if (message.type === 'text' && typeof message.text === 'string') setMessages((items) => [...items, { id: crypto.randomUUID(), kind: 'text', from: 'them', text: message.text!, at: Date.now() }])
        if (message.type === 'game' && typeof message.game === 'string') setMessages((items) => [...items, { id: crypto.randomUUID(), kind: 'game', from: 'them', text: message.game!, at: Date.now() }])
      } catch { /* Ignore malformed data channel messages. */ }
    }
  }, [])

  const createOffer = useCallback(async (iceRestart = false) => {
    const peer = peerRef.current
    if (!peer || !socket || makingOffer.current || peer.signalingState !== 'stable') return
    try {
      makingOffer.current = true
      localSignalReady.current = false
      localCandidates.current = []
      const offer = await peer.createOffer(iceRestart ? { iceRestart: true } : undefined)
      await peer.setLocalDescription(offer)
      if (peer.iceGatheringState !== 'complete') await new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 1200)
        const onGathering = () => { if (peer.iceGatheringState === 'complete') { window.clearTimeout(timeout); peer.removeEventListener('icegatheringstatechange', onGathering); resolve() } }
        peer.addEventListener('icegatheringstatechange', onGathering)
      })
      sendSignal('rtc:offer', peer.localDescription)
      localSignalReady.current = true
      localCandidates.current.splice(0).forEach((candidate) => sendSignal('rtc:ice-candidate', candidate))
    } catch { setMediaMessage('Reconnecting your callâ€¦') }
    finally { makingOffer.current = false }
  }, [sendSignal, socket])

  const attachLocalTracks = useCallback(async (mode: ChatMode, facingMode: 'user' | 'environment' = facingRef.current) => {
    const peer = peerRef.current
    if (!peer) return
    const current = localRef.current
    const hasAudio = Boolean(current?.getAudioTracks().length)
    const hasVideo = Boolean(current?.getVideoTracks().length)
    const wantAudio = mode !== 'text'
    const wantVideo = mode === 'video'
    const audioSenders = peer.getSenders().filter((sender) => sender.track?.kind === 'audio')
    const videoSenders = peer.getSenders().filter((sender) => sender.track?.kind === 'video')

    if (!wantAudio && hasAudio) {
      current!.getAudioTracks().forEach((track) => { peer.removeTrack(peer.getSenders().find((sender) => sender.track === track)!); track.stop() })
    }
    if (!wantVideo && hasVideo) {
      current!.getVideoTracks().forEach((track) => { const sender = peer.getSenders().find((item) => item.track === track); if (sender) peer.removeTrack(sender); track.stop() })
    }
    const needsAudio = wantAudio && !hasAudio
    const needsVideo = wantVideo && !hasVideo
    if (needsAudio || needsVideo || (wantVideo && facingMode !== facingRef.current && hasVideo)) {
      let acquired: MediaStream
      let permissionNote = ''
      try {
        acquired = await navigator.mediaDevices.getUserMedia({ audio: needsAudio, video: wantVideo ? { facingMode: facingMode } : false })
      } catch {
        if (mode === 'video' && needsAudio && needsVideo) {
          try {
            acquired = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode } })
            permissionNote = 'Microphone permission was denied. Camera video is still available.'
          } catch {
            setMediaMessage('Camera or microphone permission was denied. You can still chat by text.')
            return
          }
        } else {
          setMediaMessage(wantVideo ? 'Camera permission was denied. You can still chat by voice or text.' : 'Microphone permission was denied. You can still chat by text.')
          return
        }
      }
      const tracks = [...(current?.getTracks() ?? [])]
      for (const track of acquired.getTracks()) {
        if (track.kind === 'video') {
          const old = tracks.findIndex((item) => item.kind === 'video')
          if (old >= 0) { tracks[old].stop(); tracks.splice(old, 1) }
          tracks.push(track)
          const sender = videoSenders[0]
          if (sender) { await sender.replaceTrack(track); void capVideoSenderBitrate(sender) }
          else void capVideoSenderBitrate(peer.addTrack(track, acquired))
        } else if (track.kind === 'audio') {
          tracks.push(track)
          if (!audioSenders.length) peer.addTrack(track, acquired)
        }
      }
      const combined = new MediaStream(tracks)
      localRef.current = combined
      setLocalStream(combined)
      setMediaMessage(permissionNote)
    }
    if (!wantAudio && current) {
      const combined = new MediaStream(current.getTracks().filter((track) => track.readyState === 'live'))
      localRef.current = combined; setLocalStream(combined)
    }
    if (!wantVideo && current) {
      const combined = new MediaStream(current.getTracks().filter((track) => track.readyState === 'live'))
      localRef.current = combined; setLocalStream(combined)
    }
    if (wantVideo && !hasVideo && !needsVideo) setCameraOn(true)
  }, [])

  useEffect(() => {
    if (!socket || !match) return
    cleanUp()
    const startMode = initialModeRef.current
    setActiveMode(startMode)
    initiatorRef.current = match.partnerMeta.isInitiator
    politeRef.current = !match.partnerMeta.isInitiator
    const peer = makePeer(match)
    peerRef.current = peer
    peer.onicecandidate = (event) => {
      if (!event.candidate) return
      const candidate = event.candidate.toJSON()
      if (localSignalReady.current) sendSignal('rtc:ice-candidate', candidate)
      else localCandidates.current.push(candidate)
    }
    peer.ontrack = (event) => {
      const stream = remoteRef.current ?? new MediaStream()
      if (!stream.getTracks().some((track) => track.id === event.track.id)) stream.addTrack(event.track)
      const snapshot = new MediaStream(stream.getTracks())
      remoteRef.current = snapshot; setRemoteStream(snapshot)
    }
    peer.ondatachannel = (event) => attachChannel(event.channel)
    peer.onconnectionstatechange = () => {
      setConnectionState(peer.connectionState)
      if (peer.connectionState === 'failed' && initiatorRef.current) void createOffer(true)
      if (peer.connectionState === 'connected') setMediaMessage('')
      if (peer.connectionState === 'disconnected') {
        setMediaMessage('Connection interrupted. Trying to reconnectâ€¦')
        window.setTimeout(() => { if (peer.connectionState === 'disconnected' && initiatorRef.current) void createOffer(true) }, 2500)
      }
    }
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection
    const onNetworkChange = () => {
      if (peerRef.current !== peer || peer.connectionState === 'closed') return
      peer.restartIce()
      if (initiatorRef.current) void createOffer(true)
      else socket.emit('rtc:restart-request')
    }
    const onRestartRequest = () => {
      if (initiatorRef.current && peerRef.current === peer) { peer.restartIce(); void createOffer(true) }
    }
    window.addEventListener('online', onNetworkChange)
    connection?.addEventListener('change', onNetworkChange)
    socket.on('rtc:restart-request', onRestartRequest)
    peer.onnegotiationneeded = () => { if (peer.remoteDescription || initiatorRef.current) void createOffer() }
    if (match.partnerMeta.isInitiator) attachChannel(peer.createDataChannel('chat-and-games', { ordered: true }))
    const mediaReady = attachLocalTracks(startMode)

    const onOffer = async (description: RTCSessionDescriptionInit) => {
      if (!peerRef.current) return
      try {
        await mediaReady
        const offerCollision = makingOffer.current || peer.signalingState !== 'stable'
        ignoreOffer.current = !politeRef.current && offerCollision
        if (ignoreOffer.current) return
        if (offerCollision && politeRef.current) await peer.setLocalDescription({ type: 'rollback' })
        await peer.setRemoteDescription(description)
        for (const candidate of pendingCandidates.current) await peer.addIceCandidate(candidate)
        pendingCandidates.current = []
        const answer = await peer.createAnswer()
        localSignalReady.current = false
        localCandidates.current = []
        await peer.setLocalDescription(answer)
        if (peer.iceGatheringState !== 'complete') await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 1200)
          const onGathering = () => { if (peer.iceGatheringState === 'complete') { window.clearTimeout(timeout); peer.removeEventListener('icegatheringstatechange', onGathering); resolve() } }
          peer.addEventListener('icegatheringstatechange', onGathering)
        })
        sendSignal('rtc:answer', peer.localDescription)
        localSignalReady.current = true
        localCandidates.current.splice(0).forEach((candidate) => sendSignal('rtc:ice-candidate', candidate))
      } catch { setMediaMessage('Could not connect this call. Tap Next to try another person.') }
    }
    const onAnswer = async (description: RTCSessionDescriptionInit) => {
      try {
        await peer.setRemoteDescription(description)
        for (const candidate of pendingCandidates.current) await peer.addIceCandidate(candidate)
        pendingCandidates.current = []
      } catch { setMediaMessage('Could not finish connecting. Trying againâ€¦') }
    }
    const onCandidate = async (candidate: RTCIceCandidateInit) => {
      if (!peerRef.current) return
      if (ignoreOffer.current) return
      if (!peer.remoteDescription) pendingCandidates.current.push(candidate)
      else await peer.addIceCandidate(candidate).catch(() => undefined)
    }
    socket.on('rtc:offer', onOffer)
    socket.on('rtc:answer', onAnswer)
    socket.on('rtc:ice-candidate', onCandidate)
    const onSocketGameMessage = (message: unknown) => { if (GameEngine.isMessage(message)) gameListeners.current.forEach((listener) => listener(message)) }
    socket.on('game:message', onSocketGameMessage)
    return () => {
      socket.off('rtc:offer', onOffer); socket.off('rtc:answer', onAnswer); socket.off('rtc:ice-candidate', onCandidate)
      socket.off('rtc:restart-request', onRestartRequest)
      window.removeEventListener('online', onNetworkChange)
      connection?.removeEventListener('change', onNetworkChange)
      socket.off('game:message', onSocketGameMessage)
      cleanUp()
    }
  }, [socket, match?.roomId, attachChannel, attachLocalTracks, cleanUp, createOffer, sendSignal])

  useEffect(() => { initialModeRef.current = initialMode }, [initialMode])

  const switchMode = useCallback(async (mode: ChatMode) => {
    setActiveMode(mode); setMediaMessage('')
    await attachLocalTracks(mode)
    if (initiatorRef.current) await createOffer()
  }, [attachLocalTracks, createOffer])

  const flipCamera = useCallback(async () => {
    const next = facingRef.current === 'user' ? 'environment' : 'user'
    facingRef.current = next
    await attachLocalTracks('video', next)
    if (initiatorRef.current) await createOffer()
  }, [attachLocalTracks, createOffer])

  const toggleMute = useCallback(() => {
    const next = !muted
    localRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next })
    setMuted(next)
  }, [muted])
  const toggleCamera = useCallback(() => {
    const next = !cameraOn
    localRef.current?.getVideoTracks().forEach((track) => { track.enabled = next })
    setCameraOn(next)
  }, [cameraOn])

  const sendMessage = useCallback((text: string, kind: 'text' | 'game' = 'text') => {
    const trimmed = text.trim()
    if (!trimmed) return
    channelRef.current?.readyState === 'open' && channelRef.current.send(JSON.stringify({ type: kind, ...(kind === 'game' ? { game: trimmed } : { text: trimmed }) }))
    setMessages((items) => [...items, { id: crypto.randomUUID(), kind, from: 'me', text: trimmed, at: Date.now() }])
  }, [])
  const sendTyping = useCallback(() => { if (channelRef.current?.readyState === 'open') channelRef.current.send(JSON.stringify({ type: 'typing' })) }, [])
  const sendBuzz = useCallback((phase: 'start' | 'end') => {
    const channel = channelRef.current
    if (!channel || channel.readyState !== 'open') return false
    channel.send(JSON.stringify({ type: 'buzz', phase }))
    return true
  }, [])
  const sendGameEvent = useCallback((message: GameEnvelope) => {
    if (activeMode === 'text' || channelRef.current?.readyState !== 'open') socket?.emit('game:message', message)
    else channelRef.current.send(JSON.stringify({ type: 'game-protocol', envelope: message }))
  }, [activeMode, socket])
  const subscribeGameMessages = useCallback((listener: (message: GameEnvelope) => void) => {
    gameListeners.current.add(listener)
    return () => { gameListeners.current.delete(listener) }
  }, [])

  return { localStream, remoteStream, messages, typing, dataReady, mediaMessage, connectionState, muted, cameraOn, activeMode, buzzing, switchMode, flipCamera, toggleMute, toggleCamera, sendMessage, sendTyping, sendBuzz, sendGameEvent, subscribeGameMessages, cleanUp }
}
